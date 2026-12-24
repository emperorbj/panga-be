import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { CredentialCipher } from './credential-cipher.js';

const newCipher = () =>
  new CredentialCipher(
    new ConfigService({
      CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    }),
  );

describe('CredentialCipher', () => {
  const cipher = newCipher();
  const stored = cipher.encrypt('my-test-token', 'api-1');

  it('gets back what it encrypted', () => {
    expect(cipher.decrypt(stored, 'api-1')).toBe('my-test-token');
  });

  it('gives a different result every time', () => {
    expect(cipher.encrypt('my-test-token', 'api-1')).not.toBe(stored);
  });

  it('refuses a changed value, another API or another key', () => {
    const changed = Buffer.from(stored, 'base64');
    changed[changed.length - 1] ^= 1;

    expect(() => cipher.decrypt(changed.toString('base64'), 'api-1')).toThrow();
    expect(() => cipher.decrypt(stored, 'api-2')).toThrow();
    expect(() => newCipher().decrypt(stored, 'api-1')).toThrow();
  });
});
