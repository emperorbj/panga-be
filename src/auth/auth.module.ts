import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmailSender } from '../email/email-sender.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { EmailConfirmationController } from './email-confirmation.controller.js';
import { EmailConfirmationService } from './email-confirmation.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { PrismaMfaStore } from './mfa.store.js';
import { PrismaRefreshTokenStore } from './refresh-token.store.js';
import { TwoFactorController } from './two-factor.controller.js';
import { TwoFactorService } from './two-factor.service.js';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        accessToken: {
          key: config.get('JWT_SECRET', { infer: true }),
          issuer: 'panga',
          audience: 'panga-api',
          ttl: '15m',
        },
        refreshToken: { ttl: '30d', absoluteTtl: '90d' },
        mfa: {
          issuer: 'Panga',
          encryption: {
            keys: [config.get('TOTP_ENCRYPTION_KEY', { infer: true })],
          },
        },
      }),
    }),
  ],
  controllers: [
    AuthController,
    EmailConfirmationController,
    TwoFactorController,
  ],
  providers: [
    AuthService,
    EmailConfirmationService,
    EmailSender,
    JwtAuthProvider,
    PrismaMfaStore,
    PrismaRefreshTokenStore,
    TwoFactorService,
  ],
})
export class AuthModule {}
