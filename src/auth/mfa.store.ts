import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type MfaStore,
  type TotpRecord,
} from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class PrismaMfaStore implements MfaStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ mfa: this });
  }

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const row = await this.prisma.mfaAuthenticator.findUnique({
      where: { userId },
    });
    if (!row) return undefined;

    return {
      secret: row.secret,
      confirmed: row.confirmed,
      pendingSecret: row.pendingSecret ?? undefined,
      lastUsedStep: row.lastUsedStep ?? undefined,
    };
  }

  async saveTotp(userId: string, record: TotpRecord | null): Promise<void> {
    if (!record) {
      await this.prisma.mfaAuthenticator.deleteMany({ where: { userId } });
      return;
    }

    const { secret, confirmed } = record;
    const pendingSecret = record.pendingSecret ?? null;
    const lastUsedStep = record.lastUsedStep ?? null;

    // GREATEST never lowers last_used_step, so a used code can't work again.
    await this.prisma.$executeRaw`
      INSERT INTO mfa_authenticators AS current
        (user_id, secret, confirmed, pending_secret, last_used_step)
      VALUES
        (${userId}, ${secret}, ${confirmed}, ${pendingSecret}, ${lastUsedStep})
      ON CONFLICT (user_id) DO UPDATE SET
        secret = excluded.secret,
        confirmed = excluded.confirmed,
        pending_secret = excluded.pending_secret,
        last_used_step =
          GREATEST(current.last_used_step, excluded.last_used_step)`;
  }

  // One conditional update, so each 6-digit code works only once.
  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const { count } = await this.prisma.mfaAuthenticator.updateMany({
      where: {
        userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      data: { lastUsedStep: step },
    });
    return count === 1;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
      this.prisma.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ userId, codeHash })),
      }),
    ]);
  }

  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const { count } = await this.prisma.mfaRecoveryCode.deleteMany({
      where: { userId, codeHash: hash },
    });
    return count === 1;
  }

  countRecoveryCodes(userId: string): Promise<number> {
    return this.prisma.mfaRecoveryCode.count({ where: { userId } });
  }

  // Save first, then count, so guesses sent together all see each other.
  async recordMfaFailure(
    userId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    await this.prisma.mfaFailure.create({
      data: { userId, failedAt: new Date(now) },
    });
    const failures = await this.countMfaFailures(userId, windowMs, now);

    await this.prisma.mfaFailure.deleteMany({
      where: { failedAt: { lte: new Date(now - windowMs) } },
    });
    return failures;
  }

  countMfaFailures(
    userId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    return this.prisma.mfaFailure.count({
      where: { userId, failedAt: { gt: new Date(now - windowMs) } },
    });
  }

  async clearMfaFailures(userId: string): Promise<void> {
    await this.prisma.mfaFailure.deleteMany({ where: { userId } });
  }
}
