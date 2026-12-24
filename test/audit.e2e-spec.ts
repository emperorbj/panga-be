import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuditService } from './../src/audit/audit.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('Audit log (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let owner: { id: string; token: string };

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

  // Skips register and login, which have their own tests.
  const createUser = async () => {
    const { id } = await prisma.user.create({
      data: {
        email: `${randomUUID()}-${runId}@example.test`,
        passwordHash: 'unused',
      },
    });
    return { id, token: (await app.get(TokenService).issue(id)).accessToken };
  };

  const send = (
    method: 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    token = owner.token,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const readLog = () =>
    prisma.auditLog.findMany({
      where: { workspaceId },
      select: { action: true, actorId: true, targetId: true, details: true },
      orderBy: { id: 'asc' },
    });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  // Each test gets its own workspace with one owner.
  beforeEach(async () => {
    owner = await createUser();
    ({ id: workspaceId } = await prisma.workspace.create({
      data: {
        name,
        memberships: { create: { userId: owner.id, role: 'OWNER' } },
      },
    }));
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await prisma.workspace.deleteMany({
      where: { name: { contains: runId } },
    });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('records changes to the workspace, invitations and members', async () => {
    const base = `/workspaces/${workspaceId}`;
    const guest = await createUser();
    const invite = async () =>
      (await send('post', `${base}/invitations`, { role: 'VIEWER' })).body;

    await send('patch', base, { name: `New ${runId}` }).expect(200);
    const cancelled = await invite();
    await send('delete', `${base}/invitations/${cancelled.id}`).expect(204);
    const used = await invite();
    await send(
      'post',
      '/invitations/accept',
      { token: used.token },
      guest.token,
    ).expect(200);
    await send('patch', `${base}/members/${guest.id}`, {
      role: 'MEMBER',
    }).expect(204);
    await send('post', `${base}/leave`, undefined, guest.token).expect(204);

    const byOwner = { actorId: owner.id, details: null };
    const byGuest = { actorId: guest.id, details: null };
    expect(await readLog()).toEqual([
      {
        ...byOwner,
        action: 'WORKSPACE_RENAMED',
        targetId: workspaceId,
        details: { name: `New ${runId}` },
      },
      {
        ...byOwner,
        action: 'INVITATION_CREATED',
        targetId: cancelled.id,
        details: { role: 'VIEWER' },
      },
      { ...byOwner, action: 'INVITATION_CANCELLED', targetId: cancelled.id },
      {
        ...byOwner,
        action: 'INVITATION_CREATED',
        targetId: used.id,
        details: { role: 'VIEWER' },
      },
      {
        ...byGuest,
        action: 'MEMBER_JOINED',
        targetId: guest.id,
        details: { role: 'VIEWER' },
      },
      {
        ...byOwner,
        action: 'MEMBER_ROLE_CHANGED',
        targetId: guest.id,
        details: { role: 'MEMBER' },
      },
      { ...byGuest, action: 'MEMBER_REMOVED', targetId: guest.id },
    ]);
  });

  it('records changes to APIs, but never the credential', async () => {
    const apis = `/workspaces/${workspaceId}/apis`;
    const api = {
      name: 'Shop API',
      baseUrl: 'https://api.example.test',
      environment: 'PRODUCTION',
    };
    const secret = `test-token-${runId}`;

    const { id } = (await send('post', apis, api).expect(201)).body;
    await send('patch', `${apis}/${id}`, { name: 'Renamed' }).expect(200);
    await send('put', `${apis}/${id}/credentials`, {
      type: 'BEARER',
      secret,
    }).expect(204);
    await send('delete', `${apis}/${id}/credentials`).expect(204);
    await send('delete', `${apis}/${id}`).expect(204);

    const log = await readLog();
    const entry = { actorId: owner.id, targetId: id, details: null };
    expect(log).toEqual([
      { ...entry, action: 'API_CREATED', details: api },
      { ...entry, action: 'API_UPDATED', details: { name: 'Renamed' } },
      { ...entry, action: 'CREDENTIAL_SAVED', details: { type: 'BEARER' } },
      { ...entry, action: 'CREDENTIAL_REMOVED' },
      {
        ...entry,
        action: 'API_DELETED',
        details: { name: 'Renamed', baseUrl: api.baseUrl },
      },
    ]);
    expect(JSON.stringify(log)).not.toContain(secret);
  });

  it('records one deletion when two people delete at once', async () => {
    const apis = `/workspaces/${workspaceId}/apis`;

    for (let i = 0; i < 20; i++) {
      const { id } = (
        await send('post', apis, {
          name: 'Shop API',
          baseUrl: `https://api-${i}.example.test`,
          environment: 'PRODUCTION',
        }).expect(201)
      ).body;
      const responses = await Promise.all([
        send('delete', `${apis}/${id}`),
        send('delete', `${apis}/${id}`),
      ]);
      expect(
        responses.map(({ status }) => status).sort((a, b) => a - b),
      ).toEqual([204, 404]);
    }
  });

  describe('GET /audit-logs', () => {
    const show = (query = '', token = owner.token, id = workspaceId) =>
      request(app.getHttpServer())
        .get(`/workspaces/${id}/audit-logs${query}`)
        .set('Authorization', `Bearer ${token}`);

    it('shows who did what', async () => {
      await send('patch', `/workspaces/${workspaceId}`, {
        name: `New ${runId}`,
      }).expect(200);

      const { body } = await show().expect(200);

      expect(body).toEqual({
        entries: [
          {
            id: expect.any(String),
            action: 'WORKSPACE_RENAMED',
            actor: {
              id: owner.id,
              email: expect.stringContaining('@example.test'),
            },
            targetId: workspaceId,
            details: { name: `New ${runId}` },
            createdAt: expect.any(String),
          },
        ],
        nextCursor: null,
      });
    });

    it('shows 50 per page, newest first, each entry once', async () => {
      // Many at the same moment, which is where paging can go wrong.
      await prisma.auditLog.createMany({
        data: Array.from({ length: 101 }, (_, i) => ({
          workspaceId,
          action: 'API_UPDATED' as const,
          targetId: randomUUID(),
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, Math.floor(i / 40))),
        })),
      });

      const pages = [];
      let cursor: string | null = null;
      do {
        const page: request.Response = await show(
          cursor ? `?cursor=${cursor}` : '',
        ).expect(200);
        pages.push(page.body.entries);
        cursor = page.body.nextCursor;
      } while (cursor);

      expect(pages.map((page) => page.length)).toEqual([50, 50, 1]);
      const all = pages.flat();
      expect(new Set(all.map(({ id }) => id)).size).toBe(101);
      const times: string[] = all.map(({ createdAt }) => createdAt);
      expect(times).toEqual(times.toSorted((a, b) => b.localeCompare(a)));
    });

    it('is only for owners', async () => {
      const guest = await createUser();
      await show('', guest.token).expect(404);
      await prisma.membership.create({
        data: { userId: guest.id, workspaceId, role: 'MEMBER' },
      });
      await show('', guest.token).expect(403);
    });

    it('never shows entries from another workspace', async () => {
      const other = await prisma.workspace.create({
        data: {
          name,
          auditLogs: {
            create: { action: 'API_CREATED', targetId: randomUUID() },
          },
        },
        include: { auditLogs: true },
      });

      const { body } = await show(`?cursor=${other.auditLogs[0].id}`).expect(
        200,
      );

      expect(body.entries).toEqual([]);
      await show('?cursor=abc').expect(400);
    });
  });

  it('records nothing when the change is refused', async () => {
    const base = `/workspaces/${workspaceId}`;

    await send('post', `${base}/leave`).expect(409);
    await send('delete', `${base}/members/${randomUUID()}`).expect(404);
    await send('delete', `${base}/apis/${randomUUID()}`).expect(404);

    expect(await readLog()).toEqual([]);
  });

  it('undoes the change when it cannot be recorded', async () => {
    vi.spyOn(app.get(AuditService), 'record').mockRejectedValue(
      new Error('Audit log is down'),
    );

    await send('patch', `/workspaces/${workspaceId}`, {
      name: `New ${runId}`,
    }).expect(500);

    const workspace = await prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
    });
    expect(workspace.name).toBe(name);
  });
});
