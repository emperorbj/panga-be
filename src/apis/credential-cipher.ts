import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Encrypts API credentials. Stored as base64 of: iv + tag + encrypted text. */
@Injectable()
export class CredentialCipher {
  private readonly key: Buffer;

  constructor(config: ConfigService<Env, true>) {
    this.key = Buffer.from(
      config.get('CREDENTIALS_ENCRYPTION_KEY', { infer: true }),
      'base64',
    );
  }

  encrypt(secret: string, apiId: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    // Ties the result to this API, so it can't be copied to another one.
    cipher.setAAD(Buffer.from(apiId));

    const encrypted = Buffer.concat([
      cipher.update(secret, 'utf8'),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
      'base64',
    );
  }

  /** Throws if the stored value was changed or belongs to another API. */
  decrypt(stored: string, apiId: string): string {
    const data = Buffer.from(stored, 'base64');
    const iv = data.subarray(0, IV_BYTES);
    const tag = data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const encrypted = data.subarray(IV_BYTES + TAG_BYTES);

    const decipher = createDecipheriv(ALGORITHM, this.key, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(apiId));
    decipher.setAuthTag(tag);
    return (
      decipher.update(encrypted, undefined, 'utf8') + decipher.final('utf8')
    );
  }
}
