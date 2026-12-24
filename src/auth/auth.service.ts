import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import {
  createConfirmation,
  EmailConfirmationService,
} from './email-confirmation.service.js';
import { toSecondFactor } from './second-factor.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    private readonly emailConfirmations: EmailConfirmationService,
  ) {}

  async register({ email, password, workspaceName }: RegisterDto) {
    const { token, saved } = createConfirmation();
    const user = await this.createUser(
      { email, password, workspaceName },
      saved,
    );
    return {
      ...user,
      emailSent: await this.emailConfirmations.send(email, token),
    };
  }

  private async createUser(
    { email, password, workspaceName }: RegisterDto,
    confirmation: ReturnType<typeof createConfirmation>['saved'],
  ) {
    const passwordHash = await this.passwordHasher.hash(password);

    try {
      return await this.prisma.user.create({
        data: {
          email,
          passwordHash,
          emailConfirmations: { create: confirmation },
          memberships: {
            create: {
              role: 'OWNER',
              workspace: { create: { name: workspaceName } },
            },
          },
        },
        select: { id: true, email: true, createdAt: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
  }

  async login({ email, password, code }: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true },
    });

    // Runs even when there's no user, so both failures take the same time.
    const valid = await this.passwordHasher.verify(
      password,
      user?.passwordHash,
    );
    if (!user || !valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.tokenService.issue(user.id, {
      method: 'password',
      claims: { amr: ['pwd'] },
      // Only checked for users who turned on 2FA.
      secondFactor: code ? toSecondFactor(code) : undefined,
    });
  }

  refresh(refreshToken: string) {
    return this.tokenService.refresh(refreshToken);
  }

  async logout(refreshToken: string) {
    await this.tokenService.revoke(refreshToken);
  }
}
