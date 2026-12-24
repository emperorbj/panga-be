import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { SCHEDULE_QUEUE } from './scan-queue.js';
import { ScheduledScans } from './scheduled-scans.js';

const TEN_MINUTES = 10 * 60 * 1000;

/** Looks for scans that are due, every 10 minutes. */
@Processor(SCHEDULE_QUEUE)
export class ScheduleProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(ScheduleProcessor.name);

  constructor(
    private readonly scheduledScans: ScheduledScans,
    @InjectQueue(SCHEDULE_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    // The same id each time, so there is only one, however many workers run.
    await this.queue.upsertJobScheduler(
      'find-due-scans',
      { every: TEN_MINUTES },
      { opts: { removeOnComplete: true, removeOnFail: true } },
    );
  }

  async process(): Promise<void> {
    await this.scheduledScans.startDue();
  }

  @OnWorkerEvent('failed')
  onFailed(_job: Job | undefined, error: Error): void {
    this.logger.error('Could not look for due scans', error.stack);
  }
}
