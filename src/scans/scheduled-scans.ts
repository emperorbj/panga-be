import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { ScanSchedule } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SCAN_QUEUE, type ScanJob } from './scan-queue.js';

const ONE_DAY = 24 * 60 * 60 * 1000;
const INTERVALS = { DAILY: ONE_DAY, WEEKLY: 7 * ONE_DAY };

/**
 * The next turn after now. Keeps the time of day, and skips the turns that
 * were missed while the worker was off.
 */
export function getNextScanAt(
  schedule: keyof typeof INTERVALS,
  dueAt: Date,
  now: Date,
): Date {
  const interval = INTERVALS[schedule];
  const late = (now.getTime() - dueAt.getTime()) % interval;
  return new Date(now.getTime() - late + interval);
}

/** Starts the scans that are due. */
@Injectable()
export class ScheduledScans {
  private readonly logger = new Logger(ScheduledScans.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(SCAN_QUEUE) private readonly queue: Queue<ScanJob>,
  ) {}

  async startDue(): Promise<void> {
    const apis = await this.prisma.api.findMany({
      where: { nextScanAt: { lte: new Date() } },
      select: { id: true },
      orderBy: { nextScanAt: 'asc' },
    });
    for (const { id } of apis) {
      try {
        await this.startIfDue(id);
      } catch (error) {
        // One API with a problem must not stop the others.
        this.logger.error(`Could not start a scan of API ${id}`, error);
      }
    }
  }

  async startIfDue(apiId: string): Promise<void> {
    const scanId = await this.prisma.$transaction(async (tx) => {
      // Locks the API, so nobody can turn the schedule off, or start a scan,
      // while we decide.
      const [api] = await tx.$queryRaw<
        { schedule: ScanSchedule; nextScanAt: Date | null }[]
      >`
        SELECT schedule, next_scan_at AS "nextScanAt" FROM apis
        WHERE id = ${apiId}::uuid FOR UPDATE`;
      const now = new Date();
      if (!api?.nextScanAt || api.nextScanAt > now || api.schedule === 'OFF') {
        return null;
      }

      await tx.api.update({
        where: { id: apiId },
        data: { nextScanAt: getNextScanAt(api.schedule, api.nextScanAt, now) },
      });
      const scan =
        (await tx.scan.findFirst({ where: { apiId, finishedAt: null } })) ??
        (await tx.scan.create({ data: { apiId, trigger: 'SCHEDULED' } }));
      return scan.id;
    });

    if (scanId) {
      // Does nothing if an unfinished scan is still in the queue.
      await this.queue.add('scan', { scanId }, { jobId: scanId });
    }
  }
}
