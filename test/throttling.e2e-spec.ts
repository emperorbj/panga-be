import { PasswordHasher } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('Request limits (e2e)', () => {
  let app: INestApplication<App>;

  const login = (visitor: string) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .set('x-client-ip', visitor)
      .send({ email: 'nobody@example.test', password: 'wrong' });

  const loginMany = async (visitor: string, times: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      statuses.push((await login(visitor)).status);
    }
    return statuses;
  };

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Real password checks are slow on purpose, and this test does many.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('counts each visitor apart behind API Gateway', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'x-client-ip');

    expect((await loginMany('203.0.113.7', 11)).at(-1)).toBe(429);
    expect((await login('203.0.113.8')).status).toBe(401);
  });

  it('cannot be avoided with a fake header elsewhere', async () => {
    await loginMany('203.0.113.7', 10);

    expect((await login('203.0.113.8')).status).toBe(429);
  });
});
