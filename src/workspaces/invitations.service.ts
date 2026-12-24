import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
  constructor(private readonly prisma: PrismaService) {}

  async create(workspaceId: string, role: Role) {
    const token = randomBytes(32).toString('base64url');

    const invitation = await this.prisma.workspaceInvitation.create({
      data: {
        workspaceId,
        role,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + SEVEN_DAYS),
      },
      select: invitationFields,
    });
    return { ...invitation, token };
  }

  list(workspaceId: string) {
    return this.prisma.workspaceInvitation.findMany({
      where: { workspaceId, expiresAt: { gt: new Date() } },
      select: invitationFields,
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancel(workspaceId: string, invitationId: string) {
    const { count } = await this.prisma.workspaceInvitation.deleteMany({
      where: { id: invitationId, workspaceId },
    });
    if (count === 0) {
      throw new NotFoundException('Invitation not found');
    }
  }

  async accept(userId: string, token: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Deleting the invitation is what makes it work only once.
        const { role, workspace } = await tx.workspaceInvitation.delete({
          where: {
            tokenHash: hashToken(token),
            expiresAt: { gt: new Date() },
          },
          select: {
            role: true,
            workspace: { select: { id: true, name: true } },
          },
        });
        await tx.membership.create({
          data: { userId, workspaceId: workspace.id, role },
        });
        return { ...workspace, role };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2025') {
          throw new NotFoundException('Invitation is invalid or has expired');
        }
        if (error.code === 'P2002') {
          throw new ConflictException('You are already in this workspace');
        }
      }
      throw error;
    }
  }
}
