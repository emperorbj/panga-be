import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('GET /me (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let accessToken: string;

  const runId = randomUUID();
  const email = `ada-${runId}@example.test`;
  const workspaceName = `Shop Team ${runId}`;
  const password = 'correct-horse-battery';

  const getMe = (token: string) =>
    request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password, workspaceName })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    accessToken = login.body.accessToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await app.close();
  });

  it('returns the logged-in user and their workspaces', async () => {
    const response = await getMe(accessToken).expect(200);

    expect(response.body).toEqual({
      id: expect.any(String),
      email,
      createdAt: expect.any(String),
      emailConfirmed: false,
      twoFactorEnabled: false,
      workspaces: [
        { id: expect.any(String), name: workspaceName, role: 'OWNER' },
      ],
    });
  });

  it('rejects a request without a token', async () => {
    await request(app.getHttpServer()).get('/me').expect(401);
  });

  it('rejects a token that was changed', async () => {
    const [header, , signature] = accessToken.split('.');
    const payload = Buffer.from(JSON.stringify({ sub: randomUUID() })).toString(
      'base64url',
    );

    await getMe(`${header}.${payload}.${signature}`).expect(401);
  });

  // Keep this last: it deletes the user the other tests rely on.
  it('rejects a valid token once the user is deleted', async () => {
    await prisma.user.delete({ where: { email } });

    await getMe(accessToken).expect(401);
  });
});
