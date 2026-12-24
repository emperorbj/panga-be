import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const workspaceFields = { id: true, name: true, createdAt: true } as const;

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  create(userId: string, name: string) {
    return this.prisma.workspace.create({
      data: { name, memberships: { create: { userId, role: 'OWNER' } } },
      select: workspaceFields,
    });
  }

  async getDetails(workspaceId: string) {
    const { memberships, ...workspace } =
      await this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: {
          ...workspaceFields,
          memberships: {
            select: {
              userId: true,
              role: true,
              createdAt: true,
              user: { select: { email: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });

    return {
      ...workspace,
      members: memberships.map(({ userId, role, createdAt, user }) => ({
        userId,
        email: user.email,
        role,
        joinedAt: createdAt,
      })),
    };
  }

  rename(workspaceId: string, name: string) {
    return this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.update({
        where: { id: workspaceId },
        data: { name },
        select: workspaceFields,
      });
      await this.audit.record(tx, {
        workspaceId,
        action: 'WORKSPACE_RENAMED',
        targetId: workspaceId,
        details: { name },
      });
      return workspace;
    });
  }
}
