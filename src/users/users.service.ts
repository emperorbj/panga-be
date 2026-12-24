import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: string) {
    const { memberships, mfaAuthenticator, emailConfirmedAt, ...user } =
      await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          emailConfirmedAt: true,
          createdAt: true,
          mfaAuthenticator: { select: { confirmed: true } },
          memberships: {
            select: {
              role: true,
              workspace: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });

    return {
      ...user,
      emailConfirmed: emailConfirmedAt !== null,
      twoFactorEnabled: mfaAuthenticator?.confirmed ?? false,
      workspaces: memberships.map(({ role, workspace }) => ({
        ...workspace,
        role,
      })),
    };
  }
}
