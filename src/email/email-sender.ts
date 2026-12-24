import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

interface Email {
  to: string[];
  subject: string;
  /** Plain text, so names from users can't add HTML to our emails. */
  text: string;
}

@Injectable()
export class EmailSender {
  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Sends an email with Brevo, or throws. */
  async send({ to, subject, text }: Email): Promise<void> {
    const response = await fetch(BREVO_URL, {
      method: 'POST',
      headers: {
        'api-key': this.config.get('BREVO_API_KEY', { infer: true }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: this.config.get('BREVO_SENDER_EMAIL', { infer: true }),
          name: this.config.get('BREVO_SENDER_NAME', { infer: true }),
        },
        to: to.map((email) => ({ email })),
        subject,
        textContent: text,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = await response.text();
    if (!response.ok) {
      throw new Error(
        `Brevo answered ${response.status}: ${answer.slice(0, 200)}`,
      );
    }
  }
}
