import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

export const SCAN_QUEUE = 'scans';
export const SCHEDULE_QUEUE = 'schedule';
export const ALERT_QUEUE = 'alerts';

/** What a job holds. Everything else stays in Postgres. */
export interface ScanJob {
  scanId: string;
}

/** Tells the API and the worker where Redis is. */
export const QueueConnectionModule = BullModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => ({
    connection: { url: config.get('REDIS_URL', { infer: true }) },
  }),
});

/** The API and the worker both add scans, so they share these settings. */
export const ScanQueueModule = BullModule.registerQueue({
  name: SCAN_QUEUE,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    // Postgres has the history, so Redis only keeps unfinished jobs.
    removeOnComplete: true,
    removeOnFail: true,
  },
});

/** Emails about scans. Only the worker adds and sends them. */
export const AlertQueueModule = BullModule.registerQueue({
  name: ALERT_QUEUE,
  defaultJobOptions: {
    // Waits 30 seconds, then twice as long each time: about an hour in all.
    attempts: 8,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: true,
  },
});
