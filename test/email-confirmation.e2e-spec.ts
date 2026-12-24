import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { EmailSender } from './../src/email/email-sender.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('Email confirmation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let email: string;
  let accessToken: string;
  const sendEmail = vi.fn<EmailSender['send']>();

  const runId = randomUUID();
  const workspaceName = `Shop Team ${runId}`;

  // At most 64 characters are allowed before the @.
  const newEmail = () => `${randomUUID().slice(0, 8)}-${runId}@example.test`;

  const post = (path: string, body?: object, token = accessToken) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const register = () =>
    request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'correct-horse-battery', workspaceName })
      .expect(201);

  // No login needed.
  const confirm = (token: string) =>
    request(app.getHttpServer())
      .post('/auth/email-confirmation/confirm')
      .send({ token });

  const resend = () => post('/auth/email-confirmation/resend');

  /** The token is on its own line in the email. */
  const sentToken = (call = 0) =>
    sendEmail.mock.calls[call][0].text.split('\n\n')[2];

  const isConfirmed = async () => {
    const { body } = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    return body.emailConfirmed;
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailSender)
      .useValue({ send: sendEmail })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  // Each test gets its own user, who has just registered.
  beforeEach(async () => {
    sendEmail.mockReset();
    email = newEmail();
    const { body } = await register();
    accessToken = (await app.get(TokenService).issue(body.id)).accessToken;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { name: workspaceName } });
    await prisma.user.deleteMany({ where: { email: { contains: runId } } });
    await app.close();
  });

  it('confirms with the token from the email, once', async () => {
    expect(sendEmail).toHaveBeenCalledExactlyOnceWith({
      to: [email],
      subject: 'Confirm your email for panga',
      text: expect.any(String),
    });
    expect(await isConfirmed()).toBe(false);

    await confirm(sentToken()).expect(204);

    expect(await isConfirmed()).toBe(true);
    await confirm(sentToken()).expect(404);
    await resend().expect(409);
  });

  it('never saves the token itself', async () => {
    const saved = await prisma.emailConfirmation.findMany({
      where: { user: { email } },
    });

    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain(sentToken());
  });

  it('rejects expired and unknown tokens', async () => {
    await prisma.emailConfirmation.updateMany({
      where: { user: { email } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await confirm(sentToken()).expect(404);
    await confirm('unknown').expect(404);
    expect(await isConfirmed()).toBe(false);
  });

  it('still registers when the email fails, and can send another', async () => {
    sendEmail.mockReset();
    sendEmail.mockRejectedValueOnce(new Error('Brevo is down'));
    email = newEmail();

    const { body } = await register();
    expect(body.emailSent).toBe(false);

    accessToken = (await app.get(TokenService).issue(body.id)).accessToken;
    const second = await resend().expect(200);
    expect(second.body).toEqual({ emailSent: true });
    await confirm(sentToken(1)).expect(204);
  });

  it('sends at most 5 a day, also when asked many times at once', async () => {
    // Registering sent the first one.
    const responses = await Promise.all(Array.from({ length: 10 }, resend));

    const statuses = responses.map(({ status }) => status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(4);
    expect(statuses.filter((status) => status === 429)).toHaveLength(6);
    expect(sendEmail).toHaveBeenCalledTimes(5);

    // A day later, it works again.
    await prisma.emailConfirmation.updateMany({
      where: { user: { email } },
      data: { expiresAt: new Date() },
    });
    await resend().expect(200);
  });

  it('needs a login to send another', async () => {
    await post('/auth/email-confirmation/resend', undefined, 'no').expect(401);
  });
});
