import { AuthenticationContext } from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/jwt-auth.provider.js';
import type { AuditAction, Prisma } from '../generated/prisma/client.js';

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
  constructor(private readonly auth: AuthenticationContext<AuthUser>) {}

  /** Pass the transaction of the change, so both are saved or neither is. */
  async record(tx: Prisma.TransactionClient, entry: AuditEntry) {
    await tx.auditLog.create({
      data: { ...entry, actorId: this.auth.requireUser().id },
    });
  }
}
