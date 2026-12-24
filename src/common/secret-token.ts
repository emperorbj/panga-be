import { createHash, randomBytes } from 'node:crypto';

export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** Email the token, and save only its hash. */
export function createSecretToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
