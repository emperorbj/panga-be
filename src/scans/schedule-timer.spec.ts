import { Logger } from '@nestjs/common';
import { ScheduleTimer } from './schedule-timer.js';
import type { ScheduledScans } from './scheduled-scans.js';

const HALF_AN_HOUR = 30 * 60 * 1000;

describe('ScheduleTimer', () => {
  const startDue = vi.fn<ScheduledScans['startDue']>();
  const timer = new ScheduleTimer({ startDue } as unknown as ScheduledScans);

  beforeEach(() => {
    vi.useFakeTimers();
    startDue.mockReset();
  });

  afterEach(() => {
    timer.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('looks at once, then every 30 minutes, until it is stopped', async () => {
    timer.onApplicationBootstrap();
    expect(startDue).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2 * HALF_AN_HOUR);
    expect(startDue).toHaveBeenCalledTimes(3);

    timer.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(HALF_AN_HOUR);
    expect(startDue).toHaveBeenCalledTimes(3);
  });

  it('keeps looking after an error', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    startDue.mockRejectedValueOnce(new Error('Database is down'));

    timer.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(HALF_AN_HOUR);

    expect(log).toHaveBeenCalledOnce();
    expect(startDue).toHaveBeenCalledTimes(2);
  });
});
