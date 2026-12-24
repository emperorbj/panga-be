import { randomUUID } from 'node:crypto';
import { AuthenticationContext, TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { EndpointsService } from './../src/apis/endpoints.service.js';
import { AppModule } from './../src/app.module.js';
import { safeGet } from './../src/common/safe-get.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// These tests decide what the address in a link answers.
vi.mock('./../src/common/safe-get.js', async (original) => ({
  ...(await original<typeof import('./../src/common/safe-get.js')>()),
  safeGet: vi.fn(),
}));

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

  const importLink = (url: unknown, token = member.token, id = apiId) =>
    request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/apis/${id}/openapi/link`)
      .set('Authorization', `Bearer ${token}`)
      .send({ url });

  const linkAnswers = (status: number, body = '') =>
    vi.mocked(safeGet).mockResolvedValue({
      status,
      headers: {},
      body,
      latencyMs: 1,
      certificateExpiresAt: new Date(),
    });

  const list = (token = member.token, id = apiId) =>
    request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/apis/${id}/endpoints`)
      .set('Authorization', `Bearer ${token}`);

  const idsByPath = async (): Promise<Record<string, string>> =>
    Object.fromEntries(
      (await list().expect(200)).body.map(
        ({ path, id }: { path: string; id: string }) => [path, id],
      ),
    );

  const savePathValues = (
    endpointId: string,
    body: object,
    token = member.token,
    id = apiId,
  ) =>
    request(app.getHttpServer())
      .put(
        `/workspaces/${workspaceId}/apis/${id}/endpoints/${endpointId}/path-values`,
      )
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const link = 'https://api.example.test/openapi.json?version=1';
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
    vi.mocked(safeGet).mockReset();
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

    const products = { method: 'GET', path: '/products', requiresAuth: false };
    const orders = { method: 'POST', path: '/orders', requiresAuth: true };
    const changes = { added: [products, orders], removed: [], changed: [] };
    expect(response.body).toEqual(changes);

    const id = expect.any(String);
    expect((await list().expect(200)).body).toEqual([
      { id, ...orders, pathValues: null },
      { id, ...products, pathValues: null },
    ]);

    const log = await prisma.auditLog.findMany({ where: { workspaceId } });
    expect(log).toMatchObject([
      {
        action: 'OPENAPI_IMPORTED',
        targetId: apiId,
        details: changes,
      },
    ]);
  });

  it('shows what changed and keeps the ids of the rest', async () => {
    const file = (paths: object) => JSON.stringify({ openapi: '3.1.0', paths });
    const login = { security: [{ bearer: [] }] };
    const before = {
      '/same': { get: login },
      '/opened': { get: login },
      '/closed': { get: {} },
      '/moved': { get: {} },
      '/old': { get: login },
    };
    const after = {
      '/same': { get: login },
      '/opened': { get: {} },
      '/closed': { get: login },
      '/moved': { post: {} },
      '/new': { get: {} },
    };
    await upload(file(before)).expect(200);
    const idsBefore = await idsByPath();

    const { body } = await upload(file(after)).expect(200);

    expect(body).toEqual({
      added: [
        { method: 'POST', path: '/moved', requiresAuth: false },
        { method: 'GET', path: '/new', requiresAuth: false },
      ],
      removed: [
        { method: 'GET', path: '/moved', requiresAuth: false },
        { method: 'GET', path: '/old', requiresAuth: true },
      ],
      changed: [
        { method: 'GET', path: '/opened', requiresAuth: false },
        { method: 'GET', path: '/closed', requiresAuth: true },
      ],
    });
    const idsAfter = await idsByPath();
    expect(Object.keys(idsAfter).sort()).toEqual(Object.keys(after).sort());
    for (const path of ['/same', '/opened', '/closed']) {
      expect(idsAfter[path]).toBe(idsBefore[path]);
    }

    const again = await upload(file(after)).expect(200);
    expect(again.body).toEqual({ added: [], removed: [], changed: [] });
  });

  it('handles 1000 endpoints that all change', async () => {
    const file = (operation: object) =>
      JSON.stringify({
        openapi: '3.1.0',
        paths: Object.fromEntries(
          Array.from({ length: 1000 }, (_, i) => [`/${i}`, { get: operation }]),
        ),
      });
    await upload(file({})).expect(200);
    const opened = await upload(file({ security: [{ a: [] }] })).expect(200);
    expect(opened.body.changed).toHaveLength(1000);

    const replaced = await upload(fileWith('/only')).expect(200);
    expect(replaced.body.removed).toHaveLength(1000);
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

  it('imports a file from a link', async () => {
    linkAnswers(200, fileWith('/linked'));

    const response = await importLink(link).expect(200);

    expect(response.body.added).toMatchObject([{ path: '/linked' }]);
    // Only the address: no credential goes with it.
    expect(safeGet).toHaveBeenCalledExactlyOnceWith(link);
  });

  it('keeps the list when a link does not work', async () => {
    await upload(fileWith('/old')).expect(200);

    linkAnswers(404);
    const missing = await importLink(link).expect(422);
    expect(missing.body.message).toBe('File not found');
    linkAnswers(200, '<html>Docs</html>');
    await importLink(link).expect(400);

    expect((await list().expect(200)).body).toMatchObject([{ path: '/old' }]);
  });

  it.each([
    'http://api.example.test/openapi.json',
    'https://user:secret@api.example.test/openapi.json',
    'file:///etc/passwd',
    'api.example.test/openapi.json',
    `https://api.example.test/${'a'.repeat(2048)}`,
    null,
    undefined,
  ])('rejects the link %s', async (url) => {
    await importLink(url).expect(400);
    expect(safeGet).not.toHaveBeenCalled();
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

  it('saves, keeps and removes example values for a path', async () => {
    await upload(fileWith('/orders/{id}', '/orders')).expect(200);
    const ids = await idsByPath();
    const save = (values: unknown, path = '/orders/{id}') =>
      savePathValues(ids[path], { values });

    const { body } = await save({ id: '1' }).expect(200);

    const saved = {
      id: ids['/orders/{id}'],
      method: 'GET',
      path: '/orders/{id}',
      requiresAuth: false,
      pathValues: { id: '1' },
    };
    expect(body).toEqual(saved);
    expect(
      await prisma.auditLog.findFirst({
        where: { workspaceId, action: 'PATH_VALUES_SAVED' },
      }),
    ).toMatchObject({
      targetId: apiId,
      details: { method: 'GET', path: '/orders/{id}', pathValues: { id: '1' } },
    });

    // Importing again keeps them, and so does a mistake.
    await upload(fileWith('/orders/{id}')).expect(200);
    await save({ id: '..' }).expect(400);
    await save({ other: '1' }).expect(400);
    await save(['1']).expect(400);
    await save(undefined).expect(400);
    expect((await list().expect(200)).body).toEqual([saved]);

    expect((await save({}).expect(200)).body.pathValues).toBeNull();
    expect((await list().expect(200)).body).toMatchObject([
      { pathValues: null },
    ]);
    await save({ id: '1' }, '/orders').expect(404); // removed by the import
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
        endpoints: {
          create: { method: 'GET', path: '/{id}', requiresAuth: false },
        },
      },
      include: { endpoints: true },
    });

    await list(viewer.token).expect(200);
    await upload(file, viewer.token).expect(403);
    await list(outsider.token).expect(404);
    await upload(file, outsider.token).expect(404);
    await importLink(link, viewer.token).expect(403);
    await importLink(link, outsider.token).expect(404);

    // Another workspace's API, through your own workspace.
    await list(member.token, theirs.id).expect(404);
    await upload(file, member.token, theirs.id).expect(404);

    const values = { values: { id: '1' } };
    const theirEndpoint = theirs.endpoints[0].id;
    await savePathValues(theirEndpoint, values, viewer.token).expect(403);
    await savePathValues(theirEndpoint, values, outsider.token).expect(404);
    await savePathValues(theirEndpoint, values).expect(404);
    await savePathValues(theirEndpoint, values, member.token, theirs.id).expect(
      404,
    );
    await savePathValues('not-a-uuid', values).expect(400);
    await importLink(link, member.token, theirs.id).expect(404);
    expect(safeGet).not.toHaveBeenCalled();
  });
});
