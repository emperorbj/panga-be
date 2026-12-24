import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CredentialCipher } from './apis/credential-cipher.js';
import { envSchema } from './config/env.js';
import { EmailSender } from './email/email-sender.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AlertProcessor } from './scans/alert-processor.js';
import { ScanProcessor } from './scans/scan-processor.js';
import {
  AlertQueueModule,
  QueueConnectionModule,
  ScanQueueModule,
  SCHEDULE_QUEUE,
} from './scans/scan-queue.js';
import { ScanRunner } from './scans/scan-runner.js';
import { ScheduleProcessor } from './scans/schedule-processor.js';
import { ScheduledScans } from './scans/scheduled-scans.js';

/** Only what a scan needs: no controllers, logins or Swagger. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    PrismaModule,
    QueueConnectionModule,
    ScanQueueModule,
    AlertQueueModule,
    BullModule.registerQueue({ name: SCHEDULE_QUEUE }),
  ],
  providers: [
    AlertProcessor,
    CredentialCipher,
    EmailSender,
    ScanProcessor,
    ScanRunner,
    ScheduleProcessor,
    ScheduledScans,
  ],
})
export class WorkerModule {}
