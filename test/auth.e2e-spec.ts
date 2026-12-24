import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('POST /auth/register (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const runId = randomUUID();
  const email = `ada-${runId}@example.test`;
  const workspaceName = `Shop Team ${runId}`;
  const password = 'correct-horse-battery';

  const register = (body: object) =>
    request(app.getHttpServer()).post('/auth/register').send(body);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await app.close();
  });

  it('creates the user as owner of a new workspace', async () => {
    const response = await register({
      email: `  ${email.toUpperCase()} `,
      password,
      workspaceName,
    }).expect(201);

    expect(response.body).toEqual({
      id: expect.any(String),
      email,
      createdAt: expect.any(String),
      emailSent: true,
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: { include: { workspace: true } } },
    });
    expect(user.passwordHash).not.toContain(password);
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0].role).toBe('OWNER');
    expect(user.memberships[0].workspace.name).toBe(workspaceName);
  });

  it('rejects an email that is already registered', async () => {
    await register({ email, password, workspaceName }).expect(409);

    const workspaces = await prisma.workspace.count({
      where: { name: workspaceName },
    });
    expect(workspaces).toBe(1);
  });

  it.each([
    ['an invalid email', { email: 'not-an-email' }],
    ['a short password', { password: 'short' }],
    ['a blank workspace name', { workspaceName: '   ' }],
    [
      'a null character in the workspace name',
      { workspaceName: 'Shop\u0000Team' },
    ],
  ])('rejects %s', async (_case, invalid) => {
    await register({ email, password, workspaceName, ...invalid }).expect(400);
  });
});
