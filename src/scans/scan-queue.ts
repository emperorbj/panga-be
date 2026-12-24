import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

export const SCAN_QUEUE = 'scans';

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
