import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { CredentialCipher } from './../src/apis/credential-cipher.js';
import { AppModule } from './../src/app.module.js';
import type { Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('APIs (e2e)', () => {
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

  const send = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token = memberToken,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/workspaces/${workspaceId}/apis${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const newApi = (changes: object = {}) => ({
    name: 'Shop API',
    baseUrl: `https://${randomUUID()}.example.test/v1`,
    environment: 'PRODUCTION',
    ...changes,
  });

  const register = async (changes?: object) => {
    const response = await send('post', '', memberToken, newApi(changes));
    expect(response.status).toBe(201);
    return response.body as { id: string; baseUrl: string };
  };

  const secret = `test-token-${runId}`;
  const saveBearer = (id: string, token = memberToken) =>
    send('put', `/${id}/credentials`, token, { type: 'BEARER', secret });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    ({ id: workspaceId } = await prisma.workspace.create({ data: { name } }));
    memberToken = await createUser('MEMBER');
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('registers, lists, edits and deletes an API', async () => {
    const input = newApi();
    const created = await send('post', '', memberToken, input).expect(201);
    expect(created.body).toEqual({
      ...input,
      id: expect.any(String),
      credentialType: null,
      credentialHeader: null,
      schedule: 'OFF',
      nextScanAt: null,
      createdAt: expect.any(String),
    });
    const path = `/${created.body.id}`;

    const list = await send('get', '').expect(200);
    expect(list.body).toContainEqual(created.body);

    const edited = await send('patch', path, memberToken, {
      environment: 'STAGING',
    }).expect(200);
    expect(edited.body).toEqual({ ...created.body, environment: 'STAGING' });

    await send('delete', path).expect(204);
    await send('get', path).expect(404);
    await send('patch', path, memberToken, { name: 'Gone' }).expect(404);
    await send('delete', path).expect(404);
  });

  it('saves the base URL in one standard form and refuses duplicates', async () => {
    const host = `${randomUUID()}.example.test`;
    const first = await register({
      baseUrl: `HTTPS://${host.toUpperCase()}:443/v1/`,
    });
    expect(first.baseUrl).toBe(`https://${host}/v1`);

    const duplicate = { baseUrl: `https://${host}/v1` };
    await send('post', '', memberToken, newApi(duplicate)).expect(409);

    const second = await register();
    await send('patch', `/${second.id}`, memberToken, duplicate).expect(409);
  });

  it.each([
    'http://api.shop.com',
    'ftp://api.shop.com',
    'api.shop.com',
    'https://user:secret@api.shop.com',
    'https://api.shop.com?key=secret',
    'https://api.shop.com#top',
    `https://api.shop.com/${'a'.repeat(2048)}`,
    '',
    null,
    123,
  ])('rejects the base URL %s', async (baseUrl) => {
    await send('post', '', memberToken, newApi({ baseUrl })).expect(400);
  });

  it.each([
    { name: null },
    { name: ' ' },
    { baseUrl: null },
    { baseUrl: 'http://api.shop.com' },
    { environment: null },
    { environment: 'MOON' },
  ])('rejects the edit %o', async (changes) => {
    const { id } = await register();
    await send('patch', `/${id}`, memberToken, changes).expect(400);
  });

  it('lets a viewer look but not change anything', async () => {
    const { id } = await register();
    const viewer = await createUser('VIEWER');

    await send('get', '', viewer).expect(200);
    await send('get', `/${id}`, viewer).expect(200);
    await send('post', '', viewer, newApi()).expect(403);
    await send('patch', `/${id}`, viewer, { name: 'Mine' }).expect(403);
    await send('delete', `/${id}`, viewer).expect(403);
    await saveBearer(id, viewer).expect(403);
    await send('delete', `/${id}/credentials`, viewer).expect(403);
  });

  it('keeps out people from outside the workspace', async () => {
    const { id } = await register();
    const outsider = await createUser();

    await send('get', '', outsider).expect(404);
    await send('get', `/${id}`, outsider).expect(404);
    await send('post', '', outsider, newApi()).expect(404);
    await send('patch', `/${id}`, outsider, { name: 'Mine' }).expect(404);
    await send('delete', `/${id}`, outsider).expect(404);
    await saveBearer(id, outsider).expect(404);
    await send('delete', `/${id}/credentials`, outsider).expect(404);
  });

  it("cannot reach another workspace's API through your own", async () => {
    const other = await prisma.workspace.create({
      data: {
        name,
        apis: {
          create: {
            name: 'Theirs',
            baseUrl: 'https://theirs.example.test',
            environment: 'PRODUCTION',
          },
        },
      },
      select: { apis: { select: { id: true } } },
    });
    const { id } = other.apis[0];
    const path = `/${id}`;

    await send('get', path).expect(404);
    await send('patch', path, memberToken, { name: 'Mine' }).expect(404);
    await send('delete', path).expect(404);
    await saveBearer(id).expect(404);
    await send('delete', `${path}/credentials`).expect(404);
  });

  describe('schedule', () => {
    const setSchedule = (id: string, schedule: unknown, token = memberToken) =>
      send('put', `/${id}/schedule`, token, { schedule });

    const registerVerified = async () => {
      const api = await register();
      await prisma.hostVerification.create({
        data: {
          workspaceId,
          host: new URL(api.baseUrl).host,
          code: 'unused',
          verifiedAt: new Date(),
        },
      });
      return api;
    };

    it('turns scheduled scans on and off', async () => {
      const api = await registerVerified();

      const on = await setSchedule(api.id, 'DAILY').expect(200);
      expect(on.body).toEqual({
        ...api,
        schedule: 'DAILY',
        nextScanAt: expect.any(String),
      });
      // Due right away.
      expect(Date.parse(on.body.nextScanAt)).toBeLessThanOrEqual(Date.now());

      // The same choice again changes nothing, so it starts no extra scan.
      const again = await setSchedule(api.id, 'DAILY').expect(200);
      expect(again.body).toEqual(on.body);

      const off = await setSchedule(api.id, 'OFF').expect(200);
      expect(off.body).toEqual(api);
      expect(
        await prisma.auditLog.findMany({
          where: { targetId: api.id, action: 'SCHEDULE_CHANGED' },
          select: { details: true },
          orderBy: { createdAt: 'asc' },
        }),
      ).toEqual([
        { details: { schedule: 'DAILY' } },
        { details: { schedule: 'OFF' } },
      ]);
    });

    it('needs a verified host and a known schedule', async () => {
      const { id } = await register();

      await setSchedule(id, 'WEEKLY').expect(422);
      await setSchedule(id, 'HOURLY').expect(400);
      await setSchedule(id, null).expect(400);
      expect((await send('get', `/${id}`)).body.schedule).toBe('OFF');
    });

    it('checks who is asking', async () => {
      const { id } = await registerVerified();
      const theirs = await prisma.api.create({
        data: {
          name: 'Theirs',
          baseUrl: 'https://theirs.example.test',
          environment: 'PRODUCTION',
          workspace: { create: { name } },
        },
      });

      await setSchedule(id, 'DAILY', await createUser('VIEWER')).expect(403);
      await setSchedule(id, 'DAILY', await createUser()).expect(404);
      await setSchedule(theirs.id, 'DAILY').expect(404);
      await setSchedule('not-a-uuid', 'DAILY').expect(400);
    });
  });

  it('stores a credential encrypted and never sends it back', async () => {
    const { id } = await register();
    await saveBearer(id).expect(204);

    const response = await send('get', `/${id}`).expect(200);
    expect(response.body.credentialType).toBe('BEARER');
    expect(response.text).not.toContain(secret);

    const stored = await prisma.api.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(
      app.get(CredentialCipher).decrypt(stored.credentialEncrypted!, id),
    ).toBe(secret);
  });

  it('replaces and removes a credential', async () => {
    const { id } = await register();
    await send('put', `/${id}/credentials`, memberToken, {
      type: 'API_KEY',
      headerName: 'X-API-Key',
      secret,
    }).expect(204);
    expect((await send('get', `/${id}`)).body).toMatchObject({
      credentialType: 'API_KEY',
      credentialHeader: 'X-API-Key',
    });

    await saveBearer(id).expect(204);
    expect((await send('get', `/${id}`)).body).toMatchObject({
      credentialType: 'BEARER',
      credentialHeader: null,
    });

    await send('delete', `/${id}/credentials`).expect(204);
    const stored = await prisma.api.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({
      credentialType: null,
      credentialEncrypted: null,
    });
  });

  it('removes the credential only when the API moves to another server', async () => {
    const { id, baseUrl } = await register();
    await saveBearer(id).expect(204);

    const samePlace = await send('patch', `/${id}`, memberToken, {
      name: 'Renamed',
      baseUrl: `${baseUrl}/v2`,
    }).expect(200);
    expect(samePlace.body.credentialType).toBe('BEARER');

    const moved = await send('patch', `/${id}`, memberToken, {
      baseUrl: `https://${randomUUID()}.example.test`,
    }).expect(200);
    expect(moved.body.credentialType).toBeNull();
    const stored = await prisma.api.findUniqueOrThrow({ where: { id } });
    expect(stored.credentialEncrypted).toBeNull();
  });

  it.each([
    { type: 'BEARER' },
    { type: 'BEARER', secret: '' },
    { type: 'BEARER', secret: 'Bearer abc' },
    { type: 'BEARER', secret: 'abc\r\nX-Evil: 1' },
    { type: 'PASSWORD', secret: 'abc' },
    { type: 'API_KEY', secret: 'abc' },
    { type: 'API_KEY', secret: 'abc', headerName: 'X-Key: 1' },
    { type: 'API_KEY', secret: 'abc', headerName: 'Host' },
  ])('rejects the credential %o', async (credential) => {
    const { id } = await register();
    await send('put', `/${id}/credentials`, memberToken, credential).expect(
      400,
    );
  });
});
