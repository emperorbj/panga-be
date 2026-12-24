import { ConfigService } from '@nestjs/config';
import { EmailSender } from './email-sender.js';

describe('EmailSender', () => {
  const sender = new EmailSender(
    new ConfigService({
      BREVO_API_KEY: 'test-key',
      BREVO_SENDER_EMAIL: 'panga@example.test',
      BREVO_SENDER_NAME: 'Panga',
    }),
  );
  const email = { to: ['ada@example.test'], subject: 'Hello', text: 'Hi Ada' };

  const answerWith = (status: number, body: object) => {
    const fakeFetch = vi.fn<typeof fetch>(async () =>
      Response.json(body, { status }),
    );
    vi.stubGlobal('fetch', fakeFetch);
    return fakeFetch;
  };

  afterEach(() => vi.unstubAllGlobals());

  it('sends the email to Brevo', async () => {
    const fakeFetch = answerWith(201, { messageId: '1' });

    await sender.send(email);

    const [url, options] = fakeFetch.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options?.headers).toMatchObject({ 'api-key': 'test-key' });
    expect(JSON.parse(options?.body as string)).toEqual({
      sender: { email: 'panga@example.test', name: 'Panga' },
      to: [{ email: 'ada@example.test' }],
      subject: 'Hello',
      textContent: 'Hi Ada',
    });
  });

  it('throws when Brevo refuses, without showing the key', async () => {
    answerWith(401, { message: 'Key not found' });

    const error = await sender.send(email).catch((cause: Error) => cause);

    expect(String(error)).toContain('401');
    expect(String(error)).toContain('Key not found');
    expect(String(error)).not.toContain('test-key');
  });
});
