import { AuthenticationContext } from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/jwt-auth.provider.js';
import type { AuditAction, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const PAGE_SIZE = 50;

interface AuditEntry {
  workspaceId: string;
  action: AuditAction;
  /** The id of the member, invitation, API or workspace that changed. */
  targetId: string;
  /** The new values. Never put secrets in here. */
  details?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  constructor(
    private readonly auth: AuthenticationContext<AuthUser>,
    private readonly prisma: PrismaService,
  ) {}

  /** Pass the transaction of the change, so both are saved or neither is. */
  async record(tx: Prisma.TransactionClient, entry: AuditEntry) {
    await tx.auditLog.create({
      data: { ...entry, actorId: this.auth.requireUser().id },
    });
  }

  /** Returns one page, newest first, starting after the cursor. */
  async list(workspaceId: string, cursor?: string) {
    const found = await this.prisma.auditLog.findMany({
      where: { workspaceId },
      select: {
        id: true,
        action: true,
        actor: { select: { id: true, email: true } },
        targetId: true,
        details: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      // One more than we show, to know if there is a next page.
      take: PAGE_SIZE + 1,
    });
    const entries = found.slice(0, PAGE_SIZE);
    return {
      entries,
      nextCursor: found.length > PAGE_SIZE ? entries[PAGE_SIZE - 1].id : null,
    };
  }
}
