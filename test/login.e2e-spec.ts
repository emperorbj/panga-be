import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('POST /auth/login (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const runId = randomUUID();
  const email = `ada-${runId}@example.test`;
  const workspaceName = `Shop Team ${runId}`;
  const password = 'correct-horse-battery';

  const login = (body: object) =>
    request(app.getHttpServer()).post('/auth/login').send(body);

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
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await app.close();
  });

  it('returns an access and refresh token', async () => {
    const response = await login({
      email: email.toUpperCase(),
      password,
    }).expect(200);

    expect(response.body).toEqual({
      accessToken: expect.any(String),
      expiresIn: 900,
      refreshToken: expect.any(String),
    });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await login({
      email,
      password: 'wrong-password',
    }).expect(401);
    const unknownEmail = await login({
      email: `nobody-${runId}@example.test`,
      password,
    }).expect(401);

    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('rejects a missing password', async () => {
    await login({ email }).expect(400);
  });

  it('blocks an account after 10 attempts', async () => {
    const limited = `limit-${runId}@example.test`;

    // No password: every attempt counts, without the slow password check.
    for (let attempt = 1; attempt <= 10; attempt++) {
      await login({ email: limited }).expect(400);
    }
    await login({ email: limited, password }).expect(429);
  });
});
