import { randomUUID } from 'node:crypto';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import type { ScanSchedule } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ALERT_QUEUE,
  SCAN_QUEUE,
  SCHEDULE_QUEUE,
  type ScanJob,
} from './../src/scans/scan-queue.js';
import { ScanProcessor } from './../src/scans/scan-processor.js';
import { ScheduleProcessor } from './../src/scans/schedule-processor.js';
import { ScheduledScans } from './../src/scans/scheduled-scans.js';
import { WorkerModule } from './../src/worker.module.js';

const ONE_HOUR = 60 * 60 * 1000;
const hoursFromNow = (hours: number) => new Date(Date.now() + hours * ONE_HOUR);

describe('Scheduled scans (e2e)', () => {
  let worker: TestingModule;
  let prisma: PrismaService;
  let scheduledScans: ScheduledScans;
  let queue: Queue<ScanJob>;
  let workspaceId: string;

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

  const createApi = async (
    nextScanAt: Date | null,
    schedule: ScanSchedule = 'DAILY',
  ) =>
    (
      await prisma.api.create({
        data: {
          workspaceId,
          name: 'Shop API',
          baseUrl: `https://api.example.test/${randomUUID()}`,
          environment: 'PRODUCTION',
          schedule,
          nextScanAt,
        },
      })
    ).id;

  const getScans = (apiId: string) =>
    prisma.scan.findMany({ where: { apiId } });

  beforeAll(async () => {
    // Without the two parts that run by themselves. They could start scans of
    // the real APIs in this database.
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(getSharedConfigToken())
      .useValue({
        connection: { url: process.env.REDIS_URL },
        prefix: `test-${runId}`,
      })
      .overrideProvider(ScanProcessor)
      .useValue({})
      .overrideProvider(ScheduleProcessor)
      .useValue({})
      .compile();
    await worker.init();
    prisma = worker.get(PrismaService);
    scheduledScans = worker.get(ScheduledScans);
    queue = worker.get(getQueueToken(SCAN_QUEUE));
    workspaceId = (await prisma.workspace.create({ data: { name } })).id;
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await queue.obliterate({ force: true });
    for (const name of [SCHEDULE_QUEUE, ALERT_QUEUE]) {
      await worker.get<Queue>(getQueueToken(name)).obliterate({ force: true });
    }
    await prisma.workspace.deleteMany({ where: { name } });
    await worker.close();
  });

  it('starts a scan that is due, and plans the next one', async () => {
    const dueAt = hoursFromNow(-1);
    const apiId = await createApi(dueAt);

    await scheduledScans.startIfDue(apiId);

    const [scan, ...others] = await getScans(apiId);
    expect(others).toEqual([]);
    expect(scan).toMatchObject({ status: 'QUEUED', trigger: 'SCHEDULED' });
    expect(await queue.getJob(scan.id)).toMatchObject({
      data: { scanId: scan.id },
      opts: { attempts: 3 },
    });
    expect(await prisma.api.findUnique({ where: { id: apiId } })).toMatchObject(
      {
        nextScanAt: new Date(dueAt.getTime() + 24 * ONE_HOUR),
      },
    );
  });

  it('does nothing when a scan is not due', async () => {
    const later = await createApi(hoursFromNow(1));
    const off = await createApi(null, 'OFF');

    for (const id of [later, off, randomUUID()]) {
      await scheduledScans.startIfDue(id);
      expect(await getScans(id)).toEqual([]);
    }
  });

  it('skips a turn while another scan is running', async () => {
    const apiId = await createApi(hoursFromNow(-1));
    const { id } = await prisma.scan.create({ data: { apiId } });

    await scheduledScans.startIfDue(apiId);

    expect(await getScans(apiId)).toMatchObject([{ id, trigger: 'MANUAL' }]);
    const api = await prisma.api.findUniqueOrThrow({ where: { id: apiId } });
    expect(api.nextScanAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('starts one scan when two workers look at once', async () => {
    // One pair can pass by luck, so race 20 pairs.
    for (let i = 0; i < 20; i++) {
      const apiId = await createApi(hoursFromNow(-1));

      await Promise.all([
        scheduledScans.startIfDue(apiId),
        scheduledScans.startIfDue(apiId),
      ]);

      expect(await getScans(apiId)).toHaveLength(1);
    }
  });

  it('stays off when a user turns it off at the same time', async () => {
    for (let i = 0; i < 20; i++) {
      const id = await createApi(hoursFromNow(-1));

      await Promise.all([
        scheduledScans.startIfDue(id),
        prisma.api.update({
          where: { id },
          data: { schedule: 'OFF', nextScanAt: null },
        }),
      ]);

      expect(await prisma.api.findUnique({ where: { id } })).toMatchObject({
        schedule: 'OFF',
        nextScanAt: null,
      });
    }
  });

  it('looks at every API that is due, even after an error', async () => {
    const first = await createApi(hoursFromNow(-3));
    const second = await createApi(hoursFromNow(-2));
    const later = await createApi(hoursFromNow(1));
    worker.useLogger(false);
    // Only looks, so this can't scan the real APIs in this database.
    const start = vi
      .spyOn(scheduledScans, 'startIfDue')
      .mockRejectedValue(new Error('Test'));

    await scheduledScans.startDue();

    const ids = start.mock.calls.map(([id]) => id);
    expect(ids).toEqual(expect.arrayContaining([first, second]));
    expect(ids).not.toContain(later);
  });

  it('sets one timer, however often the worker starts', async () => {
    const timers = worker.get<Queue>(getQueueToken(SCHEDULE_QUEUE));
    const processor = new ScheduleProcessor(scheduledScans, timers);

    await processor.onApplicationBootstrap();
    await processor.onApplicationBootstrap();

    expect(await timers.getJobSchedulers()).toMatchObject([
      { key: 'find-due-scans', every: 600_000 },
    ]);
  });
});
