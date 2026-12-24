import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

export const SCAN_QUEUE = 'scans';
export const SCHEDULE_QUEUE = 'schedule';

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
