import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('POST /auth/refresh and /auth/logout (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const runId = randomUUID();
  const email = `ada-${runId}@example.test`;
  const workspaceName = `Shop Team ${runId}`;
  const password = 'correct-horse-battery';

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(path).send(body);

  const refresh = (refreshToken: string) =>
    post('/auth/refresh', { refreshToken });

  const login = async (): Promise<string> => {
    const response = await post('/auth/login', { email, password }).expect(200);
    return response.body.refreshToken;
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    await post('/auth/register', { email, password, workspaceName }).expect(
      201,
    );
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await app.close();
  });

  it('swaps a refresh token for a working new pair', async () => {
    const first = await login();
    const response = await refresh(first).expect(200);

    expect(response.body).toEqual({
      accessToken: expect.any(String),
      expiresIn: 900,
      refreshToken: expect.any(String),
    });
    expect(response.body.refreshToken).not.toBe(first);

    await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${response.body.accessToken}`)
      .expect(200);
  });

  it('cancels the whole login when an old token is reused', async () => {
    const first = await login();
    const second = (await refresh(first).expect(200)).body.refreshToken;

    await refresh(first).expect(401);
    await refresh(second).expect(401);
  });

  it('logs out one device and leaves the other logged in', async () => {
    const phone = await login();
    const laptop = await login();

    await post('/auth/logout', { refreshToken: phone }).expect(204);

    await refresh(phone).expect(401);
    await refresh(laptop).expect(200);
  });

  it('never stores the refresh token itself', async () => {
    const token = await login();
    const stored = await prisma.refreshToken.findMany({
      where: { user: { email } },
    });

    expect(stored.length).toBeGreaterThan(0);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('rejects unknown and missing tokens', async () => {
    await refresh('not-a-real-token').expect(401);
    await post('/auth/refresh', {}).expect(400);
  });
});
