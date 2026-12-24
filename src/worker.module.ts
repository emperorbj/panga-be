import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CredentialCipher } from './apis/credential-cipher.js';
import { envSchema } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ScanProcessor } from './scans/scan-processor.js';
import { QueueConnectionModule, SCAN_QUEUE } from './scans/scan-queue.js';
import { ScanRunner } from './scans/scan-runner.js';

/** Only what a scan needs: no controllers, logins or Swagger. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    PrismaModule,
    QueueConnectionModule,
    BullModule.registerQueue({ name: SCAN_QUEUE }),
  ],
  providers: [CredentialCipher, ScanProcessor, ScanRunner],
})
export class WorkerModule {}
