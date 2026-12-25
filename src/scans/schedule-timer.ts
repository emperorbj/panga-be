import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ScheduledScans } from './scheduled-scans.js';

const HALF_AN_HOUR = 30 * 60 * 1000;

/**
 * Looks for scans that are due when the worker starts, and then every 30
 * minutes. Each look wakes Neon for at least 5 minutes, and its free plan has
 * about 400 hours a month.
 *
 * Not a BullMQ timer, because that asks Redis every 10 seconds. Several
 * workers may look at once: startIfDue starts each scan only once.
 */
@Injectable()
export class ScheduleTimer implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ScheduleTimer.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly scheduledScans: ScheduledScans) {}

  onApplicationBootstrap(): void {
    void this.look();
    this.timer = setInterval(() => void this.look(), HALF_AN_HOUR);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async look(): Promise<void> {
    try {
      await this.scheduledScans.startDue();
    } catch (error) {
      this.logger.error('Could not look for due scans', error);
    }
  }
}
