import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuthUser {
  id: string;
  email: string;
  emailConfirmedAt: Date | null;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}

@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly prisma: PrismaService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  // Runs after the token's signature and expiry have been checked.
  async validate({ sub }: JwtClaims): Promise<AuthUser | null> {
    if (!sub) return null;

    return this.prisma.user.findUnique({
      where: { id: sub },
      select: { id: true, email: true, emailConfirmedAt: true },
    });
  }
}
