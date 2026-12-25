import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { minutes, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApisModule } from './apis/apis.module.js';
import { AppController } from './app.controller.js';
import { accountEmail } from './auth/account-email.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { getClientIp } from './common/client-ip.js';
import { envSchema } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ScansModule } from './scans/scans.module.js';
import { QueueConnectionModule } from './scans/scan-queue.js';
import { UsersModule } from './users/users.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: minutes(1),
        limit: 100,
        getTracker: getClientIp,
      },
      {
        name: 'account',
        ttl: minutes(15),
        limit: 10,
        skipIf: (context) => !accountEmail(context.switchToHttp().getRequest()),
        getTracker: (req) => `${accountEmail(req)}|${getClientIp(req)}`,
      },
    ]),
    PrismaModule,
    QueueConnectionModule,
    AuthModule,
    AuditModule,
    UsersModule,
    WorkspacesModule,
    ApisModule,
    ScansModule,
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'panga',
    }),
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, transform: true }),
    },
  ],
})
export class AppModule {}
