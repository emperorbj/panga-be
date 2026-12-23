import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiForbiddenResponse, ApiNotFoundResponse } from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import type { AuthUser } from '../auth/jwt-auth.provider.js';
import type { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MINIMUM_ROLE = 'minimumWorkspaceRole';
const RANK: Record<Role, number> = { VIEWER: 1, MEMBER: 2, OWNER: 3 };

type WorkspaceRequest = Request<{ workspaceId: string }> & { user: AuthUser };

@Injectable()
export class WorkspaceRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const minimumRole = this.reflector.get<Role>(
      MINIMUM_ROLE,
      context.getHandler(),
    );
    const { user, params } = context
      .switchToHttp()
      .getRequest<WorkspaceRequest>();
    const { workspaceId } = params;

    const membership = isUUID(workspaceId)
      ? await this.prisma.membership.findUnique({
          where: { userId_workspaceId: { userId: user.id, workspaceId } },
          select: { role: true },
        })
      : null;

    // Same answer whether it doesn't exist or isn't theirs.
    if (!membership) {
      throw new NotFoundException('Workspace not found');
    }
    if (RANK[membership.role] < RANK[minimumRole]) {
      throw new ForbiddenException(`Requires the ${minimumRole} role`);
    }
    return true;
  }
}

/** For routes with :workspaceId. Lets in members with this role or higher. */
export const RequireWorkspaceRole = (role: Role) =>
  applyDecorators(
    SetMetadata(MINIMUM_ROLE, role),
    UseGuards(WorkspaceRoleGuard),
    ApiNotFoundResponse({
      description: 'No such workspace, or you are not a member',
      example: {
        message: 'Workspace not found',
        error: 'Not Found',
        statusCode: 404,
      },
    }),
    ...(role === 'VIEWER'
      ? []
      : [
          ApiForbiddenResponse({
            description: 'Your role in this workspace is too low',
            example: {
              message: `Requires the ${role} role`,
              error: 'Forbidden',
              statusCode: 403,
            },
          }),
        ]),
  );
