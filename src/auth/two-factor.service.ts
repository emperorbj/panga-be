import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  MfaService,
  PasswordHasher,
  TokenService,
} from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';
import { toSecondFactor } from './second-factor.js';

@Injectable()
export class TwoFactorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly mfaService: MfaService,
    private readonly tokenService: TokenService,
  ) {}

  async enroll(userId: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, passwordHash: true },
    });
    if (!(await this.passwordHasher.verify(password, user.passwordHash))) {
      throw new ForbiddenException('Wrong password');
    }

    return this.mfaService.enroll(userId, user.email);
  }

  async confirm(userId: string, code: string) {
    if (!(await this.mfaService.confirm(userId, code))) {
      throw new BadRequestException('Invalid code');
    }

    const recoveryCodes = await this.mfaService.generateRecoveryCodes(userId);
    // Logins made without 2FA must not outlive turning it on.
    await this.tokenService.revokeAll(userId);
    return { recoveryCodes };
  }

  async disable(userId: string, code: string) {
    const factor = toSecondFactor(code);
    const valid = factor.code
      ? await this.mfaService.verifyTotp(userId, factor.code)
      : await this.mfaService.verifyRecoveryCode(userId, code);
    if (!valid) {
      throw new BadRequestException('Invalid code');
    }

    await this.mfaService.disable(userId);
  }
}
