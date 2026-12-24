import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SCAN_QUEUE } from './scan-queue.js';
import { ScansController } from './scans.controller.js';
import { ScansService } from './scans.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: SCAN_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        // Postgres has the history, so Redis only keeps unfinished jobs.
        removeOnComplete: true,
        removeOnFail: true,
      },
    }),
  ],
  controllers: [ScansController],
  providers: [ScansService],
})
export class ScansModule {}
