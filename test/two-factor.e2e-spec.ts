import { createHmac, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

/** Does what an authenticator app does. `step` 1 is the next 30 seconds. */
function totp(secret: string, step = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(secret)
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step));

  const hash = createHmac('sha1', key).update(counter).digest();
  const offset = hash[hash.length - 1] & 0xf;
  const number = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return number.toString().padStart(6, '0');
}

// These tests run in order: each one continues from the one before.
describe('Two-factor authentication (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let accessToken: string;
  let refreshToken: string;
  let secret: string;
  let recoveryCodes: string[];

  const runId = randomUUID();
  const email = `ada-${runId}@example.test`;
  const workspaceName = `Shop Team ${runId}`;
  const password = 'correct-horse-battery';

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const login = (code?: string) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password, code });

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
    ({ accessToken, refreshToken } = (await login().expect(200)).body);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await app.close();
  });

  it('needs the right password to start', async () => {
    await post('/auth/2fa/enroll', { password: 'wrong-password' }).expect(403);
  });

  it('returns a QR code link and stores the secret encrypted', async () => {
    const response = await post('/auth/2fa/enroll', { password }).expect(200);
    secret = response.body.secret;

    expect(response.body.uri).toContain('otpauth://totp/Panga:');
    const stored = await prisma.mfaAuthenticator.findFirstOrThrow({
      where: { user: { email } },
    });
    expect(stored.secret).not.toContain(secret);
  });

  it('stays off until a correct code is entered', async () => {
    await post('/auth/2fa/confirm', { code: totp(secret, 100) }).expect(400);
    await login().expect(200);
  });

  it('turns on, returns recovery codes and logs out old logins', async () => {
    const response = await post('/auth/2fa/confirm', {
      code: totp(secret),
    }).expect(200);
    recoveryCodes = response.body.recoveryCodes;

    expect(recoveryCodes).toHaveLength(10);
    await post('/auth/refresh', { refreshToken }).expect(401);
    await post('/auth/2fa/enroll', { password }).expect(409);
  });

  it('asks for a code at login and accepts each code once', async () => {
    const withoutCode = await login().expect(401);
    expect(withoutCode.body.errorCode).toBe('mfa_required');

    const code = totp(secret, 1);
    const response = await login(code).expect(200);
    accessToken = response.body.accessToken;
    await login(code).expect(401);

    const me = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body.twoFactorEnabled).toBe(true);
  });

  it('accepts each recovery code once', async () => {
    await login(recoveryCodes[0]).expect(200);
    await login(recoveryCodes[0]).expect(401);
  });

  it('turns off with a valid code', async () => {
    await post('/auth/2fa/disable', { code: '000000' }).expect(400);
    await post('/auth/2fa/disable', { code: recoveryCodes[1] }).expect(204);

    await login().expect(200);
  });
});
