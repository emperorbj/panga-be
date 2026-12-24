import { randomUUID } from 'node:crypto';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { EmailSender } from './../src/email/email-sender.js';
import type { FindingChange, Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ALERT_QUEUE,
  SCAN_QUEUE,
  SCHEDULE_QUEUE,
  type ScanJob,
} from './../src/scans/scan-queue.js';
import { ScanRunner } from './../src/scans/scan-runner.js';
import { ScheduleProcessor } from './../src/scans/schedule-processor.js';
import { WorkerModule } from './../src/worker.module.js';

describe('Scans (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let queue: Queue<ScanJob>;
  let workspaceId: string;
  let apiId: string;
  let member: string;

  const sendEmail = vi.fn<EmailSender['send']>();

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;
  // Keeps these jobs away from a worker that is running on this computer.
  const redis = {
    connection: { url: process.env.REDIS_URL },
    prefix: `test-${runId}`,
  };

  const createUser = async (role?: Role, emailConfirmedAt?: Date) => {
    const { id } = await prisma.user.create({
      data: {
        email: `${randomUUID()}-${runId}@example.test`,
        passwordHash: 'unused',
        emailConfirmedAt,
        memberships: role && { create: { workspaceId, role } },
      },
    });
    return (await app.get(TokenService).issue(id)).accessToken;
  };

  const createApi = async (host = 'api.example.test') =>
    (
      await prisma.api.create({
        data: {
          workspaceId,
          name: 'Shop API',
          baseUrl: `https://${host}/${randomUUID()}`,
          environment: 'PRODUCTION',
        },
      })
    ).id;

  const start = (token = member, id = apiId) =>
    request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/apis/${id}/scans`)
      .set('Authorization', `Bearer ${token}`);

  const show = (path = '', token = member, id = apiId) =>
    request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/apis/${id}/scans${path}`)
      .set('Authorization', `Bearer ${token}`);

  const getScans = () => prisma.scan.findMany({ where: { apiId } });

  /** Runs a real worker, with a scan that does what the test wants. */
  const withWorker = async (
    run: (scanId: string) => Promise<void>,
    test: (worker: TestingModule) => Promise<void>,
  ) => {
    const worker: TestingModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(getSharedConfigToken())
      .useValue(redis)
      .overrideProvider(ScanRunner)
      .useValue({ run })
      .overrideProvider(EmailSender)
      .useValue({ send: sendEmail })
      // It could start scans of the real APIs in this database.
      .overrideProvider(ScheduleProcessor)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    try {
      await test(worker);
    } finally {
      for (const name of [SCHEDULE_QUEUE, ALERT_QUEUE]) {
        await worker
          .get<Queue>(getQueueToken(name))
          .obliterate({ force: true });
      }
      await worker.close();
    }
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(getSharedConfigToken())
      .useValue(redis)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(getQueueToken(SCAN_QUEUE));
  });

  beforeEach(async () => {
    sendEmail.mockReset();
    await queue.obliterate({ force: true });
    const workspace = await prisma.workspace.create({
      data: {
        name,
        hostVerifications: {
          create: {
            host: 'api.example.test',
            code: 'unused',
            verifiedAt: new Date(),
          },
        },
      },
    });
    workspaceId = workspace.id;
    apiId = await createApi();
    member = await createUser('MEMBER');
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('answers at once, and the worker runs the scan', async () => {
    const { body } = await start().expect(201);

    expect(body).toEqual({
      id: expect.any(String),
      trigger: 'MANUAL',
      status: 'QUEUED',
      problem: null,
      certificateExpiresAt: null,
      createdAt: expect.any(String),
      startedAt: null,
      finishedAt: null,
      score: null,
      checkedEndpoints: null,
      totalEndpoints: null,
    });
    expect(
      await prisma.auditLog.findMany({
        where: { workspaceId },
        select: { action: true, targetId: true, details: true },
      }),
    ).toEqual([
      {
        action: 'SCAN_STARTED',
        targetId: apiId,
        details: { scanId: body.id },
      },
    ]);

    const run = vi.fn(async () => {});
    await withWorker(run, () =>
      vi.waitFor(async () => {
        expect(run).toHaveBeenCalledExactlyOnceWith(body.id);
        // Finished jobs don't stay in Redis.
        expect(await queue.getJob(body.id)).toBeUndefined();
      }),
    );
  });

  it('starts one scan when two people click at once', async () => {
    // One pair can pass by luck, so race 20 pairs.
    for (let i = 0; i < 20; i++) {
      apiId = await createApi();
      const responses = await Promise.all([start(), start()]);

      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      expect(await getScans()).toHaveLength(1);
    }
  });

  it('allows a new scan when the last one has finished', async () => {
    const { body } = await start().expect(201);
    await start().expect(409);
    await prisma.scan.update({
      where: { id: body.id },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });

    await start().expect(201);
  });

  it('puts a scan back when Redis has lost it', async () => {
    const { body } = await start().expect(201);
    await queue.obliterate({ force: true });
    expect(await queue.getJob(body.id)).toBeUndefined();

    await start().expect(409);

    expect(await queue.getJob(body.id)).toMatchObject({
      data: { scanId: body.id },
    });
  });

  it('marks the scan as failed when the queue does not work', async () => {
    vi.spyOn(queue, 'add').mockRejectedValue(new Error('Redis is down'));

    await start().expect(503);

    expect(await getScans()).toMatchObject([
      {
        status: 'FAILED',
        problem: 'INTERNAL_ERROR',
        finishedAt: expect.any(Date),
      },
    ]);
  });

  it('tries a crashing scan 3 times, then marks it as failed', async () => {
    const run = vi.fn(async () => {
      throw new Error('Crash');
    });
    // The same settings, but without waiting between attempts.
    queue.jobsOpts = { ...queue.jobsOpts, backoff: 0 };
    await start().expect(201);

    await withWorker(run, () =>
      vi.waitFor(
        async () =>
          expect(await getScans()).toMatchObject([
            {
              status: 'FAILED',
              problem: 'INTERNAL_ERROR',
              finishedAt: expect.any(Date),
            },
          ]),
        5000,
      ),
    );

    expect(run).toHaveBeenCalledTimes(3);
  });

  describe('alerts', () => {
    const addChange = async (
      scanId: string,
      rule: string,
      path: string,
      change: FindingChange,
    ) => {
      await prisma.scanChange.create({
        data: {
          change,
          scan: { connect: { id: scanId } },
          finding: {
            create: {
              apiId,
              method: 'GET',
              path,
              rule,
              evidence: 'What we saw',
              firstSeenAt: new Date(),
              lastSeenAt: new Date(),
            },
          },
        },
      });
    };

    it('emails the owners about new and reopened serious findings', async () => {
      await createUser('OWNER', new Date());
      await createUser('OWNER', new Date());
      const owners = await prisma.user.findMany({
        where: { memberships: { some: { workspaceId, role: 'OWNER' } } },
      });
      await createUser('OWNER'); // has not confirmed, so gets nothing
      await start().expect(201);

      const run = async (scanId: string) => {
        await addChange(scanId, 'TOKEN_EXPOSED', '/reopened', 'REOPENED');
        await addChange(scanId, 'AUTH_NOT_ENFORCED', '/new', 'NEW');
        await addChange(scanId, 'AUTH_NOT_ENFORCED', '/fixed', 'FIXED');
        await addChange(scanId, 'NO_HSTS', '/low', 'NEW');
      };
      await withWorker(run, () =>
        vi.waitFor(() => expect(sendEmail).toHaveBeenCalledOnce()),
      );

      const [{ to, subject, text }] = sendEmail.mock.calls[0];
      expect(to.toSorted()).toEqual(owners.map(({ email }) => email).sort());
      expect(subject).toBe('2 serious problems found in Shop API');
      // The most serious first.
      expect(text).toMatch(/GET \/new[^]*GET \/reopened/);
      expect(text).not.toMatch(/\/fixed|\/low|What we saw/);
    });

    it('sends nothing when nothing serious is new', async () => {
      await createUser('OWNER', new Date());
      const { body } = await start().expect(201);

      await withWorker(
        (scanId) => addChange(scanId, 'NO_HSTS', '/low', 'NEW'),
        async (worker) => {
          const alerts = worker.get<Queue>(getQueueToken(ALERT_QUEUE));
          const add = vi.spyOn(alerts, 'add');
          await vi.waitFor(async () => {
            expect(await queue.getJob(body.id)).toBeUndefined();
            expect(await alerts.getJob(body.id)).toBeUndefined();
            expect(add).toHaveBeenCalled();
          });
        },
      );

      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('tries again when the email fails, and leaves the scan alone', async () => {
      await createUser('OWNER', new Date());
      const { body } = await start().expect(201);
      sendEmail.mockRejectedValueOnce(new Error('Brevo is down'));
      const run = vi.fn(async (scanId: string) => {
        await addChange(scanId, 'AUTH_NOT_ENFORCED', '/new', 'NEW');
        await prisma.scan.update({
          where: { id: scanId },
          data: { status: 'COMPLETED', finishedAt: new Date() },
        });
      });

      await withWorker(run, async (worker) => {
        const alerts = worker.get<Queue>(getQueueToken(ALERT_QUEUE));
        await vi.waitFor(async () => {
          expect(sendEmail).toHaveBeenCalledOnce();
          // Waiting for its second try. Don't wait 30 seconds for it.
          await (await alerts.getJob(body.id))!.promote();
        });
        await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2));
      });

      expect(run).toHaveBeenCalledOnce();
      expect(await getScans()).toMatchObject([{ status: 'COMPLETED' }]);
    });

    it('also emails about what a failed scan found', async () => {
      await createUser('OWNER', new Date());
      queue.jobsOpts = { ...queue.jobsOpts, attempts: 1 };
      await start().expect(201);

      await withWorker(
        async (scanId) => {
          await addChange(scanId, 'AUTH_NOT_ENFORCED', '/new', 'NEW');
          throw new Error('Crash');
        },
        () => vi.waitFor(() => expect(sendEmail).toHaveBeenCalledOnce()),
      );
    });
  });

  it('refuses a host that is not verified', async () => {
    apiId = await createApi('other.example.test');

    await start().expect(422);

    expect(await getScans()).toEqual([]);
    expect(await queue.count()).toBe(0);
  });

  it('lists the latest 50 scans, newest first', async () => {
    expect((await show().expect(200)).body).toEqual([]);
    await prisma.scan.createMany({
      data: Array.from({ length: 51 }, (_, i) => ({
        apiId,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    });

    const { body } = await show().expect(200);

    expect(body).toHaveLength(50);
    expect(body[0]).toEqual({
      id: expect.any(String),
      trigger: 'MANUAL',
      status: 'QUEUED',
      problem: null,
      certificateExpiresAt: null,
      createdAt: '2026-01-01T00:50:00.000Z',
      startedAt: null,
      finishedAt: null,
      score: null,
      checkedEndpoints: null,
      totalEndpoints: null,
    });
    expect(body[49].createdAt).toBe('2026-01-01T00:01:00.000Z');
  });

  it('shows one scan with its changes, findings and results', async () => {
    const orders = {
      method: 'GET',
      path: '/orders',
      statusCode: 200,
      latencyMs: 85,
      problem: null,
    } as const;
    const create = {
      method: 'POST',
      path: '/orders',
      statusCode: null,
      latencyMs: null,
      problem: 'NOT_GET',
    } as const;
    const at = (path: string) => ({ method: 'GET', path }) as const;
    const addFinding = (path: string, rule: string) =>
      prisma.finding.create({
        data: {
          ...at(path),
          apiId,
          rule,
          evidence: 'What we saw',
          firstSeenAt: new Date(),
          lastSeenAt: new Date(),
        },
      });
    const fixed = await addFinding('/a', 'AUTH_CRASH');
    const added = await addFinding('/b', 'AUTH_NOT_ENFORCED');
    const { id } = await prisma.scan.create({
      data: {
        apiId,
        status: 'COMPLETED',
        score: 75,
        checkedEndpoints: 1,
        totalEndpoints: 2,
        changes: {
          create: [
            { findingId: fixed.id, change: 'FIXED' },
            { findingId: added.id, change: 'NEW' },
          ],
        },
        certificateExpiresAt: new Date('2027-04-14T00:00:00Z'),
        results: { create: [create, orders] },
        findings: {
          create: [
            { ...at('/a'), rule: 'PERSONAL_DATA', evidence: 'Emails' },
            {
              ...at('/b'),
              rule: 'AUTH_NOT_ENFORCED',
              evidence: 'Returned 200',
            },
            { ...at('/c'), rule: 'OLD_RULE', evidence: 'No longer checked' },
          ],
        },
      },
    });

    const { body } = await show(`/${id}`).expect(200);

    expect(body).toEqual({
      id,
      trigger: 'MANUAL',
      status: 'COMPLETED',
      problem: null,
      certificateExpiresAt: '2027-04-14T00:00:00.000Z',
      createdAt: expect.any(String),
      startedAt: null,
      finishedAt: null,
      score: 75,
      checkedEndpoints: 1,
      totalEndpoints: 2,
      changes: [
        {
          change: 'NEW',
          findingId: added.id,
          rule: 'AUTH_NOT_ENFORCED',
          severity: 'CRITICAL',
          title: 'Answers without a login',
          method: 'GET',
          path: '/b',
        },
        expect.objectContaining({ change: 'FIXED', path: '/a' }),
      ],
      findings: [
        {
          rule: 'AUTH_NOT_ENFORCED',
          severity: 'CRITICAL',
          title: 'Answers without a login',
          method: 'GET',
          path: '/b',
          evidence: 'Returned 200',
          advice: expect.any(String),
          owasp: 'API2:2023 Broken Authentication',
        },
        expect.objectContaining({ rule: 'PERSONAL_DATA', severity: 'INFO' }),
      ],
      results: [orders, create],
    });
  });

  it('checks who is asking', async () => {
    const theirs = await prisma.api.create({
      data: {
        name: 'Theirs',
        baseUrl: 'https://theirs.example.test',
        environment: 'PRODUCTION',
        workspace: { create: { name } },
        scans: { create: {} },
      },
      include: { scans: true },
    });
    const viewer = await createUser('VIEWER');
    const outsider = await createUser();
    const { id } = await prisma.scan.create({ data: { apiId } });

    await show('', viewer).expect(200);
    await show(`/${id}`, viewer).expect(200);
    await show('', outsider).expect(404);
    await show(`/${id}`, outsider).expect(404);

    // Another workspace's scan, through your own workspace.
    const theirScan = `/${theirs.scans[0].id}`;
    await show('', member, theirs.id).expect(404);
    await show(theirScan, member, theirs.id).expect(404);
    await show(theirScan).expect(404);
    await show('/not-a-uuid').expect(400);

    await start(viewer).expect(403);
    await start(outsider).expect(404);
    await start(member, theirs.id).expect(404);
    await start(member, 'not-a-uuid').expect(400);

    expect(await queue.count()).toBe(0);
  });
});
