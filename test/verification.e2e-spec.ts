import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import {
  safeGet,
  SafeGetError,
  type SafeGetFailure,
} from './../src/common/safe-get.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// These tests decide what the customer's server answers.
vi.mock('./../src/common/safe-get.js', async (original) => ({
  ...(await original<typeof import('./../src/common/safe-get.js')>()),
  safeGet: vi.fn(),
}));

describe('Host verification (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let memberToken: string;

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

  // Skips register and login, which have their own tests.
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

  const createApi = async (baseUrl: string) =>
    (
      await prisma.api.create({
        data: { workspaceId, name: 'Shop', baseUrl, environment: 'PRODUCTION' },
      })
    ).id;

  const send = (method: 'get' | 'post', path: string, token = memberToken) =>
    request(app.getHttpServer())
      [method](`/workspaces/${workspaceId}/apis/${path}`)
      .set('Authorization', `Bearer ${token}`);

  const getCode = async (apiId: string) =>
    (await send('get', `${apiId}/verification`).expect(200)).body;

  const serverAnswers = (status: number, body = '') =>
    vi.mocked(safeGet).mockResolvedValue({
      status,
      headers: {},
      body,
      latencyMs: 1,
      certificateExpiresAt: new Date(),
    });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  // Each test gets its own workspace.
  beforeEach(async () => {
    vi.mocked(safeGet).mockReset();
    ({ id: workspaceId } = await prisma.workspace.create({ data: { name } }));
    memberToken = await createUser('MEMBER');
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('verifies a host once, for every API on it', async () => {
    const v1 = await createApi('https://api.example.test/v1');
    const v2 = await createApi('https://api.example.test/v2');

    const before = await getCode(v1);
    expect(before).toEqual({
      host: 'api.example.test',
      fileUrl: 'https://api.example.test/.well-known/panga-verification.txt',
      code: expect.stringMatching(/^panga-[\w-]{43}$/),
      verifiedAt: null,
    });
    expect(await getCode(v2)).toEqual(before);

    serverAnswers(200, `${before.code}\n`);
    const verified = await send('post', `${v1}/verify`).expect(200);
    expect(verified.body).toEqual({
      ...before,
      verifiedAt: expect.any(String),
    });
    expect(safeGet).toHaveBeenCalledExactlyOnceWith(before.fileUrl);

    // The second API is covered, without another visit.
    const again = await send('post', `${v2}/verify`).expect(200);
    expect(again.body).toEqual(verified.body);
    expect(safeGet).toHaveBeenCalledTimes(1);

    const log = await prisma.auditLog.findMany({ where: { workspaceId } });
    expect(log).toMatchObject([
      {
        action: 'HOST_VERIFIED',
        targetId: v1,
        details: { host: 'api.example.test' },
      },
    ]);
  });

  it('needs a new code for another host, port or workspace', async () => {
    const codes = [
      await getCode(await createApi('https://api.example.test')),
      await getCode(await createApi('https://api.example.test:8443')),
      await getCode(await createApi('https://other.example.test')),
    ];
    ({ id: workspaceId } = await prisma.workspace.create({ data: { name } }));
    memberToken = await createUser('MEMBER');
    codes.push(await getCode(await createApi('https://api.example.test')));

    expect(new Set(codes.map(({ code }) => code)).size).toBe(4);
  });

  it('gives one code when two people ask at once', async () => {
    // One try could pass by luck, so race for 20 hosts.
    for (let i = 0; i < 20; i++) {
      const id = await createApi(`https://api-${i}.example.test`);
      const [first, second] = await Promise.all([getCode(id), getCode(id)]);

      expect(first.code).toBe(second.code);
    }
  });

  it.each([
    [404, '', 'File not found'],
    [403, '', 'The file must be public, but your server refused access'],
    [302, '', 'The file must not redirect to another address'],
    [500, '', 'Your server answered with status 500'],
    [200, '<html>Home page</html>', 'The file has the wrong content'],
  ])(
    'explains a %i answer with content "%s"',
    async (status, body, message) => {
      const id = await createApi('https://api.example.test');
      serverAnswers(status, body);

      const response = await send('post', `${id}/verify`).expect(422);

      expect(response.body.message).toBe(message);
      expect((await getCode(id)).verifiedAt).toBeNull();
    },
  );

  it.each<[SafeGetFailure, string]>([
    ['BLOCKED_ADDRESS', 'This host points to a private address'],
    ['INVALID_CERTIFICATE', "Your server's https certificate is not valid"],
    ['TIMEOUT', 'Your server took too long to answer'],
    ['TOO_LARGE', 'The file is larger than 1 MB'],
    [
      'UNREACHABLE',
      'Could not connect. Check the address and that your server is running',
    ],
  ])('explains a failed visit: %s', async (reason, message) => {
    const id = await createApi('https://api.example.test');
    vi.mocked(safeGet).mockRejectedValue(new SafeGetError(reason));

    const response = await send('post', `${id}/verify`).expect(422);

    expect(response.body.message).toBe(message);
  });

  it('checks who is asking', async () => {
    const id = await createApi('https://api.example.test');
    const viewer = await createUser('VIEWER');
    const outsider = await createUser();

    await send('get', `${id}/verification`, viewer).expect(200);
    await send('post', `${id}/verify`, viewer).expect(403);
    await send('get', `${id}/verification`, outsider).expect(404);
    await send('post', `${id}/verify`, outsider).expect(404);
    await send('post', `${randomUUID()}/verify`).expect(404);
    expect(safeGet).not.toHaveBeenCalled();
  });
});
