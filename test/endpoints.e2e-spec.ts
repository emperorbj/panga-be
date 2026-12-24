import { randomUUID } from 'node:crypto';
import { AuthenticationContext, TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { EndpointsService } from './../src/apis/endpoints.service.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('API endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let apiId: string;
  let member: { id: string; token: string };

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
    return { id, token: (await app.get(TokenService).issue(id)).accessToken };
  };

  const upload = (content: string | Buffer, token = member.token, id = apiId) =>
    request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/apis/${id}/openapi`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(content), 'openapi.yaml');

  const list = (token = member.token, id = apiId) =>
    request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/apis/${id}/endpoints`)
      .set('Authorization', `Bearer ${token}`);

  const fileWith = (...paths: string[]) =>
    JSON.stringify({
      openapi: '3.1.0',
      paths: Object.fromEntries(paths.map((path) => [path, { get: {} }])),
    });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  // Each test gets its own workspace with one API.
  beforeEach(async () => {
    const workspace = await prisma.workspace.create({
      data: {
        name,
        apis: {
          create: {
            name: 'Shop API',
            baseUrl: 'https://api.example.test',
            environment: 'PRODUCTION',
          },
        },
      },
      select: { id: true, apis: { select: { id: true } } },
    });
    workspaceId = workspace.id;
    apiId = workspace.apis[0].id;
    member = await createUser('MEMBER');
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('saves the endpoints from a file', async () => {
    expect((await list().expect(200)).body).toEqual([]);

    const file = `
openapi: 3.0.3
paths:
  /products: { get: {} }
  /orders: { post: { security: [{ bearer: [] }] } }
`;
    const response = await upload(file).expect(200);

    const id = expect.any(String);
    expect(response.body).toEqual([
      { id, method: 'POST', path: '/orders', requiresAuth: true },
      { id, method: 'GET', path: '/products', requiresAuth: false },
    ]);
    expect((await list().expect(200)).body).toEqual(response.body);

    const log = await prisma.auditLog.findMany({ where: { workspaceId } });
    expect(log).toMatchObject([
      {
        action: 'OPENAPI_IMPORTED',
        targetId: apiId,
        details: { endpoints: 2 },
      },
    ]);
  });

  it('replaces the list, but keeps it when the new file is broken', async () => {
    await upload(fileWith('/old')).expect(200);
    await upload(fileWith('/new')).expect(200);
    await upload('hello').expect(400);

    const { body } = await list().expect(200);
    expect(body).toMatchObject([{ path: '/new' }]);
  });

  it('refuses a missing or very large file', async () => {
    await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/apis/${apiId}/openapi`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(400);
    await upload(Buffer.alloc(5 * 1024 * 1024 + 1)).expect(413);
  });

  it('never mixes two files uploaded at once', async () => {
    const endpoints = app.get(EndpointsService);
    const auth = app.get(AuthenticationContext);
    const importFile = (text: string) =>
      auth.run({ user: { id: member.id } }, () =>
        endpoints.importFile(workspaceId, apiId, text),
      );

    // One try could pass by luck, so race 20 pairs.
    for (let i = 0; i < 20; i++) {
      await Promise.all([
        importFile(fileWith('/a1', '/a2', '/both')),
        importFile(fileWith('/b1', '/b2', '/both')),
      ]);

      const paths = (await list().expect(200)).body.map(
        ({ path }: { path: string }) => path,
      );
      expect([
        ['/a1', '/a2', '/both'],
        ['/b1', '/b2', '/both'],
      ]).toContainEqual(paths);
    }
  });

  it('checks who is asking', async () => {
    const file = fileWith('/a');
    const viewer = await createUser('VIEWER');
    const outsider = await createUser();
    const theirs = await prisma.api.create({
      data: {
        name: 'Theirs',
        baseUrl: 'https://theirs.example.test',
        environment: 'PRODUCTION',
        workspace: { create: { name } },
      },
    });

    await list(viewer.token).expect(200);
    await upload(file, viewer.token).expect(403);
    await list(outsider.token).expect(404);
    await upload(file, outsider.token).expect(404);

    // Another workspace's API, through your own workspace.
    await list(member.token, theirs.id).expect(404);
    await upload(file, member.token, theirs.id).expect(404);
  });
});
