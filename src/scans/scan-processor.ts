import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ALERT_QUEUE,
  QUIET_WORKER,
  SCAN_QUEUE,
  type ScanJob,
} from './scan-queue.js';
import { ScanRunner } from './scan-runner.js';

/** Takes scans from the queue and runs them, up to 5 at once. */
@Processor(SCAN_QUEUE, {
  ...QUIET_WORKER,
  concurrency: 5,
  // How often a scan may be picked up again after its worker was stopped.
  maxStalledCount: 3,
})
export class ScanProcessor extends WorkerHost {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    private readonly runner: ScanRunner,
    private readonly prisma: PrismaService,
    @InjectQueue(ALERT_QUEUE) private readonly alerts: Queue<ScanJob>,
  ) {
    super();
  }

  async process(job: Job<ScanJob>): Promise<void> {
    await this.runner.run(job.data.scanId);
    // If this fails, the job runs again. The scan is done by then, so only
    // this line is repeated.
    await this.queueAlert(job.data);
  }

  private async queueAlert({ scanId }: ScanJob): Promise<void> {
    await this.alerts.add('alert', { scanId }, { jobId: scanId });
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
      // It may have found something before it failed.
      await this.queueAlert(job.data);
    } catch (cause) {
      this.logger.error('Could not finish the failed scan', cause);
    }
  }
}
