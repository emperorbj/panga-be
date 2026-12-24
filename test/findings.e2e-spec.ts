import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import type { FindingStatus, Role } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const SEEN_AT = new Date('2026-12-24T10:00:00Z');

describe('Findings (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workspaceId: string;
  let apiId: string;
  let member: string;

  const runId = randomUUID();
  const name = `Shop Team ${runId}`;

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

  const addFinding = async (
    rule: string,
    path = '/orders',
    status: FindingStatus = 'OPEN',
    id = apiId,
  ) =>
    (
      await prisma.finding.create({
        data: {
          apiId: id,
          method: 'GET',
          path,
          rule,
          evidence: 'What we saw',
          status,
          firstSeenAt: SEEN_AT,
          lastSeenAt: SEEN_AT,
        },
      })
    ).id;

  const show = (path: string, token = member, id = apiId) =>
    request(app.getHttpServer())
      .get(`/workspaces/${workspaceId}/apis/${id}/${path}`)
      .set('Authorization', `Bearer ${token}`);

  const update = (
    findingId: string,
    body: object,
    token = member,
    id = apiId,
  ) =>
    request(app.getHttpServer())
      .patch(`/workspaces/${workspaceId}/apis/${id}/findings/${findingId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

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
      include: { apis: true },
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

  it.each([
    ['json', 'application/json; charset=utf-8'],
    ['csv', 'text/csv; charset=utf-8'],
    ['html', 'text/html; charset=utf-8'],
  ])('downloads the findings as %s', async (format, type) => {
    await addFinding('TOKEN_EXPOSED', '/open');
    await addFinding('TOKEN_EXPOSED', '/fixed', 'FIXED');
    const viewer = await createUser('VIEWER');

    const { headers, body } = await show(
      `findings/export?format=${format}&status=OPEN`,
      viewer,
    )
      .buffer(true)
      .parse((res, done) => {
        res.setEncoding('utf8');
        let text = '';
        res.on('data', (part: string) => (text += part));
        res.on('end', () => done(null, text));
      })
      .expect(200);

    expect(headers['content-type']).toBe(type);
    expect(headers['content-disposition']).toBe(
      `attachment; filename="findings.${format}"`,
    );
    expect(body).toContain('/open');
    expect(body).not.toContain('/fixed');
  });

  it('refuses other formats, and people from other workspaces', async () => {
    await show('findings/export?format=pdf').expect(400);
    await show('findings/export').expect(400);
    await show('findings/export?format=csv', await createUser()).expect(404);
    await show('findings/export?format=csv', member, randomUUID()).expect(404);
  });

  it('lists findings by severity, and filters them', async () => {
    const info = await addFinding('PERSONAL_DATA', '/a');
    const high = await addFinding('TOKEN_EXPOSED', '/b', 'FIXED');
    const critical = await addFinding('AUTH_NOT_ENFORCED', '/c');
    await addFinding('OLD_RULE', '/d');
    const idsOf = async (query: string) =>
      (await show(`findings${query}`).expect(200)).body.map(
        ({ id }: { id: string }) => id,
      );

    const { body } = await show('findings').expect(200);

    expect(body[0]).toEqual({
      id: critical,
      rule: 'AUTH_NOT_ENFORCED',
      severity: 'CRITICAL',
      title: 'Answers without a login',
      method: 'GET',
      path: '/c',
      evidence: 'What we saw',
      advice: expect.any(String),
      owasp: 'API2:2023 Broken Authentication',
      status: 'OPEN',
      statusReason: null,
      firstSeenAt: SEEN_AT.toISOString(),
      lastSeenAt: SEEN_AT.toISOString(),
    });
    expect(await idsOf('')).toEqual([critical, high, info]);
    expect(await idsOf('?status=OPEN')).toEqual([critical, info]);
    expect(await idsOf('?severity=HIGH')).toEqual([high]);
    expect(await idsOf('?severity=HIGH&status=OPEN')).toEqual([]);
    await show('findings?status=open').expect(400);
    await show('findings?severity=VERY').expect(400);
  });

  it('saves what a user decides, and records it', async () => {
    const id = await addFinding('PERSONAL_DATA_PUBLIC');

    const { body } = await update(id, {
      status: 'ACCEPTED_RISK',
      reason: '  Our support address ',
    }).expect(200);

    expect(body).toMatchObject({
      id,
      status: 'ACCEPTED_RISK',
      statusReason: 'Our support address',
      severity: 'MEDIUM',
    });
    expect(
      await prisma.auditLog.findMany({
        where: { workspaceId },
        select: { action: true, targetId: true, details: true },
      }),
    ).toEqual([
      {
        action: 'FINDING_STATUS_CHANGED',
        targetId: apiId,
        details: {
          findingId: id,
          method: 'GET',
          path: '/orders',
          rule: 'PERSONAL_DATA_PUBLIC',
          status: 'ACCEPTED_RISK',
          reason: 'Our support address',
        },
      },
    ]);

    // Only accepting a risk needs a reason, and the old one goes away.
    expect(
      (await update(id, { status: 'ACKNOWLEDGED' }).expect(200)).body,
    ).toMatchObject({ status: 'ACKNOWLEDGED', statusReason: null });
    await update(id, { status: 'OPEN' }).expect(200);
  });

  it.each([
    { status: 'FIXED' },
    { reason: 'No status' },
    { status: 'ACCEPTED_RISK' },
    { status: 'ACCEPTED_RISK', reason: '  ' },
    { status: 'ACCEPTED_RISK', reason: 5 },
    { status: 'OPEN', reason: 'a'.repeat(501) },
  ])('refuses %j', async (body) => {
    const id = await addFinding('AUTH_CRASH');

    await update(id, body).expect(400);

    expect(await prisma.finding.findUnique({ where: { id } })).toMatchObject({
      status: 'OPEN',
      statusReason: null,
    });
  });

  it('does not change a finding that is already fixed', async () => {
    const id = await addFinding('AUTH_CRASH', '/orders', 'FIXED');

    await update(id, { status: 'ACKNOWLEDGED' }).expect(409);

    expect(await prisma.finding.findUnique({ where: { id } })).toMatchObject({
      status: 'FIXED',
    });
    expect(await prisma.auditLog.count({ where: { workspaceId } })).toBe(0);
  });

  it('shows the score right now and after each scan', async () => {
    const id = await addFinding('AUTH_NOT_ENFORCED');
    await addFinding('TOKEN_EXPOSED', '/a', 'ACKNOWLEDGED');
    await addFinding('SECRET_EXPOSED', '/b', 'FIXED');
    expect((await show('score').expect(200)).body).toEqual({
      score: null,
      trend: [],
    });
    const finishedAt = SEEN_AT;
    const counts = { checkedEndpoints: 2, totalEndpoints: 3, finishedAt };
    const older = await prisma.scan.create({
      data: { apiId, createdAt: SEEN_AT, score: 35, ...counts },
    });
    const newer = await prisma.scan.create({
      data: { apiId, score: 60, ...counts },
    });
    await prisma.scan.create({ data: { apiId, status: 'FAILED' } });

    const { body } = await show('score').expect(200);

    const point = { ...counts, finishedAt: finishedAt.toISOString() };
    expect(body).toEqual({
      score: 60,
      trend: [
        { scanId: newer.id, score: 60, ...point },
        { scanId: older.id, score: 35, ...point },
      ],
    });

    // An accepted risk counts at once, without a new scan.
    await update(id, { status: 'ACCEPTED_RISK', reason: 'Test' }).expect(200);
    expect((await show('score').expect(200)).body.score).toBe(85);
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
    const theirFinding = await addFinding(
      'AUTH_CRASH',
      '/x',
      'OPEN',
      theirs.id,
    );
    const mine = await addFinding('AUTH_CRASH');
    const viewer = await createUser('VIEWER');
    const outsider = await createUser();
    const body = { status: 'ACKNOWLEDGED' };

    for (const path of ['findings', 'score']) {
      await show(path, viewer).expect(200);
      await show(path, outsider).expect(404);
      await show(path, member, theirs.id).expect(404);
      await show(path, member, 'not-a-uuid').expect(400);
    }
    await update(mine, body, viewer).expect(403);
    await update(mine, body, outsider).expect(404);
    await update(theirFinding, body).expect(404);
    await update(theirFinding, body, member, theirs.id).expect(404);
    await update('not-a-uuid', body).expect(400);
    expect(
      await prisma.finding.count({
        where: { id: { in: [mine, theirFinding] }, status: 'OPEN' },
      }),
    ).toBe(2);
  });
});
