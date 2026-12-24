import { randomUUID } from 'node:crypto';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { SCAN_QUEUE, type ScanJob } from './../src/scans/scan-queue.js';
import { ScanRunner } from './../src/scans/scan-runner.js';
import { WorkerModule } from './../src/worker.module.js';

describe('Scans (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let queue: Queue<ScanJob>;
  let workspaceId: string;
  let apiId: string;
  let member: string;

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;
  // Keeps these jobs away from a worker that is running on this computer.
  const redis = {
    connection: { url: process.env.REDIS_URL },
    prefix: `test-${runId}`,
  };

  const createUser = async (role?: Role) => {
    const { id } = await prisma.user.create({
      data: {
        email: `${randomUUID()}-${runId}@example.test`,
        passwordHash: 'unused',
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

  const getScans = () => prisma.scan.findMany({ where: { apiId } });

  /** Runs a real worker, with a scan that does what the test wants. */
  const withWorker = async (
    run: (scanId: string) => Promise<void>,
    test: () => Promise<void>,
  ) => {
    const worker: TestingModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(getSharedConfigToken())
      .useValue(redis)
      .overrideProvider(ScanRunner)
      .useValue({ run })
      .compile();
    worker.useLogger(false);
    await worker.init();
    try {
      await test();
    } finally {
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
      status: 'QUEUED',
      problem: null,
      certificateExpiresAt: null,
      createdAt: expect.any(String),
      startedAt: null,
      finishedAt: null,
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

  it('refuses a host that is not verified', async () => {
    apiId = await createApi('other.example.test');

    await start().expect(422);

    expect(await getScans()).toEqual([]);
    expect(await queue.count()).toBe(0);
  });

  it('checks who is asking', async () => {
    const theirs = await prisma.api.create({
      data: {
        name: 'Theirs',
        baseUrl: 'https://theirs.example.test',
        environment: 'PRODUCTION',
        workspace: { create: { name } },
      },
    });

    await start(await createUser('VIEWER')).expect(403);
    await start(await createUser()).expect(404);
    await start(member, theirs.id).expect(404);
    await start(member, 'not-a-uuid').expect(400);

    expect(await queue.count()).toBe(0);
  });
});
