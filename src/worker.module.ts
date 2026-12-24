import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CredentialCipher } from './apis/credential-cipher.js';
import { envSchema } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ScanProcessor } from './scans/scan-processor.js';
import {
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
    BullModule.registerQueue({ name: SCHEDULE_QUEUE }),
  ],
  providers: [
    CredentialCipher,
    ScanProcessor,
    ScanRunner,
    ScheduleProcessor,
    ScheduledScans,
  ],
})
export class WorkerModule {}
