import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Prisma, type Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

const invitationFields = {
  id: true,
  role: true,
  createdAt: true,
  expiresAt: true,
} as const;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(workspaceId: string, role: Role) {
    const token = randomBytes(32).toString('base64url');

    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          role,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + SEVEN_DAYS),
        },
        select: invitationFields,
      });
      await this.audit.record(tx, {
        workspaceId,
        action: 'INVITATION_CREATED',
        targetId: invitation.id,
        details: { role },
      });
      return { ...invitation, token };
    });
  }

  list(workspaceId: string) {
    return this.prisma.workspaceInvitation.findMany({
      where: { workspaceId, expiresAt: { gt: new Date() } },
      select: invitationFields,
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancel(workspaceId: string, invitationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceInvitation.deleteMany({
        where: { id: invitationId, workspaceId },
      });
      if (count === 0) {
        throw new NotFoundException('Invitation not found');
      }
      await this.audit.record(tx, {
        workspaceId,
        action: 'INVITATION_CANCELLED',
        targetId: invitationId,
      });
    });
  }

  async accept(userId: string, token: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.workspaceInvitation.findUnique({
          where: {
            tokenHash: hashToken(token),
            expiresAt: { gt: new Date() },
          },
          select: {
            id: true,
            role: true,
            workspace: { select: { id: true, name: true } },
          },
        });
        if (!invitation) {
          throw new NotFoundException('Invitation is invalid or has expired');
        }
        // Two people can both find it, but only one can delete it. That is
        // what makes it work only once.
        const { count } = await tx.workspaceInvitation.deleteMany({
          where: { id: invitation.id },
        });
        if (count === 0) {
          throw new NotFoundException('Invitation is invalid or has expired');
        }
        const { role, workspace } = invitation;
        await tx.membership.create({
          data: { userId, workspaceId: workspace.id, role },
        });
        await this.audit.record(tx, {
          workspaceId: workspace.id,
          action: 'MEMBER_JOINED',
          targetId: userId,
          details: { role },
        });
        return { ...workspace, role };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('You are already in this workspace');
      }
      throw error;
    }
  }
}
