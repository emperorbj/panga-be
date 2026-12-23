import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const token = await this.prisma.refreshToken.findUnique({ where: { id } });
    if (!token) return undefined;

    const { revoked: _revoked, usedAt, claims, ...record } = token;
    return {
      ...record,
      ...(usedAt && { usedAt }),
      ...(claims && { claims: claims as Record<string, unknown> }),
    };
  }

  async saveRefreshToken({
    claims,
    ...record
  }: RefreshTokenRecord): Promise<void> {
    await this.prisma.refreshToken.create({
      data: { ...record, claims: claims as Prisma.InputJsonObject },
    });

    // Clean up logins that can no longer be refreshed.
    await this.prisma.$executeRaw`
      DELETE FROM refresh_tokens WHERE id IN (
        SELECT id FROM refresh_tokens
        WHERE family_expires_at <= ${record.createdAt}
        ORDER BY id FOR UPDATE
      )`;
  }

  // One conditional update: if two requests race, only one gets count 1.
  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  // Raw SQL so rows are locked in the same order every time. Otherwise two
  // requests revoking the same login could block each other (a deadlock).
  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE refresh_tokens SET revoked = true WHERE id IN (
        SELECT id FROM refresh_tokens
        WHERE family_id = ${familyId}
        ORDER BY id FOR UPDATE
      )`;
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const revoked = await this.prisma.refreshToken.findFirst({
      where: { familyId, revoked: true },
      select: { id: true },
    });
    return revoked !== null;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE refresh_tokens SET revoked = true WHERE id IN (
        SELECT id FROM refresh_tokens
        WHERE user_id = ${userId}
        ORDER BY id FOR UPDATE
      )`;
  }
}
