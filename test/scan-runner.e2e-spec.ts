import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CredentialCipher } from './../src/apis/credential-cipher.js';
import { AppModule } from './../src/app.module.js';
import { safeGet, SafeGetError } from './../src/common/safe-get.js';
import type {
  CredentialType,
  HttpMethod,
} from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ScanRunner } from './../src/scans/scan-runner.js';

// These tests decide what the customer's server answers, and don't wait.
vi.mock('./../src/common/safe-get.js', async (original) => ({
  ...(await original<typeof import('./../src/common/safe-get.js')>()),
  safeGet: vi.fn(),
}));
vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof import('node:timers/promises')>()),
  setTimeout: vi.fn(),
}));

const BASE_URL = 'https://api.example.test/v1';
const EXPIRES_AT = new Date('2027-04-14T00:00:00Z');

describe('Scan runner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: ScanRunner;
  let workspaceId: string;
  let apiId: string;
  let scanId: string;

  const name = `Shop Team ${randomUUID()}`;

  const addEndpoints = (
    ...endpoints: [method: HttpMethod, path: string, requiresAuth?: boolean][]
  ) =>
    prisma.apiEndpoint.createMany({
      data: endpoints.map(([method, path, requiresAuth = false]) => ({
        apiId,
        method,
        path,
        requiresAuth,
      })),
    });

  const answer = (status = 200) => ({
    status,
    headers: {},
    body: '{}',
    latencyMs: 85,
    certificateExpiresAt: EXPIRES_AT,
  });

  const saveKey = (
    credentialType: CredentialType = 'API_KEY',
    credentialHeader: string | null = 'X-API-Key',
  ) =>
    prisma.api.update({
      where: { id: apiId },
      data: {
        credentialType,
        credentialHeader,
        credentialEncrypted: app
          .get(CredentialCipher)
          .encrypt('my-secret', apiId),
      },
    });

  const getScan = () =>
    prisma.scan.findUniqueOrThrow({
      where: { id: scanId },
      include: {
        results: {
          omit: { scanId: true },
          orderBy: [{ path: 'asc' }, { method: 'asc' }],
        },
      },
    });

  const calledUrls = () => vi.mocked(safeGet).mock.calls.map(([url]) => url);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
      // They live in the worker, which these tests don't start.
      providers: [ScanRunner, CredentialCipher],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    runner = app.get(ScanRunner);
  });

  // Each test gets a verified API with one scan waiting.
  beforeEach(async () => {
    vi.mocked(sleep).mockClear();
    vi.mocked(safeGet).mockReset().mockResolvedValue(answer());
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
        apis: {
          create: {
            name: 'Shop API',
            baseUrl: BASE_URL,
            environment: 'PRODUCTION',
            scans: { create: {} },
          },
        },
      },
      select: { id: true, apis: { select: { id: true, scans: true } } },
    });
    workspaceId = workspace.id;
    apiId = workspace.apis[0].id;
    scanId = workspace.apis[0].scans[0].id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await app.close();
  });

  it('calls the GET endpoints and skips the rest', async () => {
    await addEndpoints(
      ['GET', '/orders'],
      ['POST', '/orders'],
      ['GET', '/orders/{id}'],
      ['GET', '/reports'],
    );
    vi.mocked(safeGet).mockImplementation(async (url) =>
      answer(url.endsWith('/reports') ? 500 : 200),
    );

    await runner.run(scanId);

    // The first one is the wake-up request.
    expect(calledUrls()).toEqual([
      BASE_URL,
      `${BASE_URL}/orders`,
      `${BASE_URL}/reports`,
    ]);
    expect(vi.mocked(safeGet).mock.calls[0][1]).toEqual({ timeoutMs: 60_000 });

    const none = { statusCode: null, latencyMs: null };
    const called = { latencyMs: 85, problem: null };
    expect(await getScan()).toMatchObject({
      status: 'COMPLETED',
      problem: null,
      certificateExpiresAt: EXPIRES_AT,
      startedAt: expect.any(Date),
      finishedAt: expect.any(Date),
      results: [
        { method: 'GET', path: '/orders', statusCode: 200, ...called },
        { method: 'POST', path: '/orders', ...none, problem: 'NOT_GET' },
        {
          method: 'GET',
          path: '/orders/{id}',
          ...none,
          problem: 'NEEDS_PATH_VALUE',
        },
        { method: 'GET', path: '/reports', statusCode: 500, ...called },
      ],
    });
  });

  it.each([
    [
      'BEARER',
      null,
      { Authorization: 'Bearer my-secret' },
      { Authorization: expect.stringMatching(/^Bearer panga-made-up-\w{32}$/) },
    ],
    [
      'API_KEY',
      'X-API-Key',
      { 'X-API-Key': 'my-secret' },
      { 'X-API-Key': expect.stringMatching(/^panga-made-up-\w{32}$/) },
    ],
  ] as const)(
    'sends a %s credential only where a login is needed',
    async (credentialType, credentialHeader, headers, madeUp) => {
      await addEndpoints(['GET', '/open'], ['GET', '/private', true]);
      await saveKey(credentialType, credentialHeader);

      await runner.run(scanId);

      expect(vi.mocked(safeGet).mock.calls).toEqual([
        [BASE_URL, { timeoutMs: 60_000 }],
        [`${BASE_URL}/open`, {}],
        [`${BASE_URL}/private`, { headers }],
        [`${BASE_URL}/private`, {}],
        [`${BASE_URL}/private`, { headers: madeUp }],
      ]);
    },
  );

  it('uses the example values for a path', async () => {
    await addEndpoints(['GET', '/orders/{id}'], ['GET', '/users/{id}']);
    await prisma.apiEndpoint.updateMany({
      where: { apiId, path: '/orders/{id}' },
      data: { pathValues: { id: 'a/1' } },
    });

    await runner.run(scanId);

    expect(calledUrls()).toEqual([BASE_URL, `${BASE_URL}/orders/a%2F1`]);
    expect((await getScan()).results).toMatchObject([
      { path: '/orders/{id}', statusCode: 200, problem: null },
      { path: '/users/{id}', problem: 'NEEDS_PATH_VALUE' },
    ]);
  });

  it('saves what is wrong, but never the private data', async () => {
    await addEndpoints(['GET', '/orders', true], ['GET', '/users']);
    await saveKey();
    vi.mocked(safeGet).mockImplementation(async (url, options) => ({
      ...answer(options?.headers?.['X-API-Key'] === undefined ? 200 : 403),
      body: url.endsWith('/users')
        ? '[{ "email": "ada@shop.com", "password": "hunter2" }]'
        : '{}',
    }));

    await runner.run(scanId);

    const findings = await prisma.scanFinding.findMany({
      where: { scanId },
      omit: { scanId: true, method: true },
      orderBy: [{ path: 'asc' }, { rule: 'asc' }],
    });
    expect(findings).toEqual([
      {
        path: '/orders',
        rule: 'AUTH_NOT_ENFORCED',
        evidence: 'Returned 200 without a key',
      },
      {
        path: '/users',
        rule: 'PASSWORD_EXPOSED',
        evidence: '1 found, for example *** in [].password',
      },
      {
        path: '/users',
        rule: 'PERSONAL_DATA_PUBLIC',
        evidence: '1 found, for example a***@shop.com in [].email',
      },
    ]);
  });

  it('sends no extra requests when the first gets no answer', async () => {
    await addEndpoints(['GET', '/orders', true]);
    await saveKey();
    vi.mocked(safeGet).mockImplementation(async (url) => {
      if (url === BASE_URL) {
        return answer();
      }
      throw new SafeGetError('TIMEOUT');
    });

    await runner.run(scanId);

    expect(safeGet).toHaveBeenCalledTimes(2);
  });

  it('sends one request at a time, with a pause for each', async () => {
    await addEndpoints(['GET', '/a'], ['GET', '/b'], ['GET', '/c']);
    let running = 0;
    let most = 0;
    vi.mocked(safeGet).mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((done) => setImmediate(done));
      running--;
      return answer();
    });

    await runner.run(scanId);

    expect(most).toBe(1);
    expect(vi.mocked(sleep).mock.calls).toEqual(Array(4).fill([500]));
  });

  it('calls at most 200 endpoints', async () => {
    await addEndpoints(
      ...Array.from({ length: 203 }, (_, i): [HttpMethod, string] => [
        'GET',
        `/${i}`,
      ]),
    );

    await runner.run(scanId);

    expect(safeGet).toHaveBeenCalledTimes(201); // and the wake-up request
    const { status, results } = await getScan();
    expect(status).toBe('COMPLETED');
    expect(
      results.filter(({ problem }) => problem === 'LIMIT_REACHED'),
    ).toHaveLength(3);
  });

  it('never contacts a host that is not verified', async () => {
    await addEndpoints(['GET', '/orders']);
    await prisma.hostVerification.updateMany({
      where: { workspaceId },
      data: { verifiedAt: null },
    });

    await runner.run(scanId);

    expect(safeGet).not.toHaveBeenCalled();
    expect(await getScan()).toMatchObject({
      status: 'FAILED',
      problem: 'HOST_NOT_VERIFIED',
      results: [],
    });
  });

  it('stops when the API does not wake up', async () => {
    await addEndpoints(['GET', '/orders']);
    vi.mocked(safeGet).mockRejectedValue(
      new SafeGetError('INVALID_CERTIFICATE'),
    );

    await runner.run(scanId);

    expect(safeGet).toHaveBeenCalledTimes(1);
    expect(await getScan()).toMatchObject({
      status: 'FAILED',
      problem: 'INVALID_CERTIFICATE',
      finishedAt: expect.any(Date),
      results: [],
    });
  });

  it('continues after a failure, but stops after 5 in a row', async () => {
    const paths = ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h', '/i', '/j'];
    await addEndpoints(
      ...paths.map((path) => ['GET', path] as [HttpMethod, string]),
    );
    vi.mocked(safeGet).mockImplementation(async (url) => {
      if (url === BASE_URL) {
        return answer();
      }
      // Too large still means the server answered, so /d starts a new count.
      throw new SafeGetError(url.endsWith('/d') ? 'TOO_LARGE' : 'TIMEOUT');
    });

    await runner.run(scanId);

    const { status, problem, results } = await getScan();
    expect({ status, problem }).toEqual({
      status: 'FAILED',
      problem: 'TIMEOUT',
    });
    expect(results.map(({ path }) => path)).toEqual(paths.slice(0, 9));
    expect(results[3].problem).toBe('TOO_LARGE');
  });

  it('continues where it stopped after a crash', async () => {
    await addEndpoints(['GET', '/a'], ['GET', '/b'], ['POST', '/c']);
    vi.mocked(safeGet).mockImplementation(async (url) => {
      if (url.endsWith('/b')) {
        throw new Error('Crash');
      }
      return answer();
    });
    await expect(runner.run(scanId)).rejects.toThrow('Crash');
    const { status, startedAt } = await getScan();
    expect(status).toBe('RUNNING');

    vi.mocked(safeGet).mockReset().mockResolvedValue(answer());
    await runner.run(scanId);

    expect(calledUrls()).toEqual([BASE_URL, `${BASE_URL}/b`]);
    const scan = await getScan();
    expect(scan).toMatchObject({ status: 'COMPLETED', startedAt });
    expect(scan.results).toHaveLength(3);

    // Running a finished scan again does nothing.
    await runner.run(scanId);
    expect(safeGet).toHaveBeenCalledTimes(2);
    expect(await getScan()).toEqual(scan);
  });

  it('stops when the API is deleted', async () => {
    await addEndpoints(['GET', '/a'], ['GET', '/b']);
    vi.mocked(safeGet).mockImplementation(async (url) => {
      if (url.endsWith('/a')) {
        await prisma.api.delete({ where: { id: apiId } });
      }
      return answer();
    });

    await expect(runner.run(scanId)).rejects.toThrow();
    await runner.run(scanId); // the retry finds nothing to do

    expect(calledUrls()).toEqual([BASE_URL, `${BASE_URL}/a`]);
  });

  it('keeps old results when an endpoint is removed', async () => {
    await addEndpoints(['GET', '/a']);
    await runner.run(scanId);

    await prisma.apiEndpoint.deleteMany({ where: { apiId } });

    expect((await getScan()).results).toMatchObject([{ path: '/a' }]);
  });
});
