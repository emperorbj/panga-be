import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import { SCAN_QUEUE, type ScanJob } from './scan-queue.js';
import { ScanRunner } from './scan-runner.js';

/** Takes scans from the queue and runs them, up to 5 at once. */
@Processor(SCAN_QUEUE, {
  concurrency: 5,
  // How often a scan may be picked up again after its worker was stopped.
  maxStalledCount: 3,
})
export class ScanProcessor extends WorkerHost {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    private readonly runner: ScanRunner,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job<ScanJob>): Promise<void> {
    await this.runner.run(job.data.scanId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ScanJob> | undefined, error: Error): Promise<void> {
    this.logger.error(`Scan ${job?.data.scanId} failed`, error.stack);
    // Without finishedOn, BullMQ will try again.
    if (!job?.finishedOn) {
      return;
    }
    try {
      await this.prisma.scan.updateMany({
        where: { id: job.data.scanId, finishedAt: null },
        data: {
          status: 'FAILED',
          problem: 'INTERNAL_ERROR',
          finishedAt: new Date(),
        },
      });
    } catch (cause) {
      this.logger.error('Could not mark the scan as failed', cause);
    }
  }
}
