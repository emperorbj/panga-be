import { normalizeIp } from '@nestjs/throttler';

/**
 * The visitor's IP address. In production every request comes from API
 * Gateway, which puts the visitor's address in this header and overwrites
 * anything they sent themselves. Elsewhere anyone could fake the header, so
 * it's only used when CLIENT_IP_HEADER is set.
 */
export function getClientIp(req: {
  ip?: string;
  headers?: Record<string, unknown>;
}): string {
  const header = process.env.CLIENT_IP_HEADER;
  const fromHeader = header && req.headers?.[header];
  return normalizeIp(
    typeof fromHeader === 'string' ? fromHeader : (req.ip ?? ''),
  );
}
