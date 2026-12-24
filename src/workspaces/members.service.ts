import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma, Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async changeRole(workspaceId: string, userId: string, role: Role) {
    await this.prisma.$transaction(async (tx) => {
      if (role !== 'OWNER') {
        await this.requireAnotherOwner(tx, workspaceId, userId);
      }
      const { count } = await tx.membership.updateMany({
        where: { workspaceId, userId },
        data: { role },
      });
      if (count === 0) {
        throw new NotFoundException('Member not found');
      }
      await this.audit.record(tx, {
        workspaceId,
        action: 'MEMBER_ROLE_CHANGED',
        targetId: userId,
        details: { role },
      });
    });
  }

  async remove(workspaceId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.requireAnotherOwner(tx, workspaceId, userId);
      const { count } = await tx.membership.deleteMany({
        where: { workspaceId, userId },
      });
      if (count === 0) {
        throw new NotFoundException('Member not found');
      }
      // When the actor and the target are the same person, they left.
      await this.audit.record(tx, {
        workspaceId,
        action: 'MEMBER_REMOVED',
        targetId: userId,
      });
    });
  }

  /** Stops a change that would leave the workspace without an owner. */
  private async requireAnotherOwner(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    userId: string,
  ) {
    // Makes changes to the same workspace wait for each other. Without this,
    // two owners leaving at the same moment would each still see the other.
    await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${workspaceId}::uuid FOR UPDATE`;

    const otherOwners = await tx.membership.count({
      where: { workspaceId, role: 'OWNER', userId: { not: userId } },
    });
    if (otherOwners === 0) {
      throw new ConflictException('A workspace needs at least one owner');
    }
  }
}
