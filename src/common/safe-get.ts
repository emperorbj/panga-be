import { lookup } from 'node:dns';
import {
  request as requestHttp,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from 'node:http';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { isPublicAddress } from './public-address.js';

const TEN_SECONDS = 10_000;
const ONE_MEGABYTE = 1024 * 1024;

export type SafeGetFailure =
  | 'BLOCKED_ADDRESS'
  | 'INVALID_CERTIFICATE'
  | 'TIMEOUT'
  | 'TOO_LARGE'
  | 'UNREACHABLE';

export class SafeGetError extends Error {
  /** Only for TOO_LARGE, because then the server did answer. */
  readonly status?: number;

  constructor(
    readonly reason: SafeGetFailure,
    options?: ErrorOptions & { status?: number },
  ) {
    super(`Request failed: ${reason}`, options);
    this.status = options?.status;
  }
}

export interface SafeResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** How long the server took to start answering, once connected. */
  latencyMs: number;
  certificateExpiresAt: Date;
}

interface SafeGetOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

// Node connects to exactly the addresses this returns, so the name can't be
// pointed somewhere else between the check and the connection.
const lookupPublic: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, []);
    } else if (!addresses.every(({ address }) => isPublicAddress(address))) {
      callback(new SafeGetError('BLOCKED_ADDRESS'), []);
    } else if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
};

// Node skips the lookup when the host is already an IP address.
function checkIpAddress({ hostname }: URL): void {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) {
    throw new SafeGetError('BLOCKED_ADDRESS');
  }
}

function send(
  url: URL,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<{ response: IncomingMessage; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    let connectedAt: number;
    const outgoing = request(url, {
      signal,
      lookup: lookupPublic,
      agent: false, // a new connection each time, so every one is checked
      headers: { 'User-Agent': 'Panga', ...headers },
    });
    outgoing
      .on('socket', (socket) =>
        socket.once('secureConnect', () => {
          connectedAt = performance.now();
        }),
      )
      .on('response', (response) =>
        resolve({
          response,
          latencyMs: Math.round(performance.now() - connectedAt),
        }),
      )
      .on('error', (error) => {
        const socket = outgoing.socket as TLSSocket | null;
        reject(
          socket?.authorizationError
            ? new SafeGetError('INVALID_CERTIFICATE', { cause: error })
            : error,
        );
      })
      .on('close', () => reject(new Error('Connection closed')))
      .end();
  });
}

async function readBody(response: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > ONE_MEGABYTE) {
      throw new SafeGetError('TOO_LARGE', { status: response.statusCode });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Sends a GET request to an https address that a customer gave us. Only
 * reaches the public internet, and returns redirects instead of following
 * them. Always use this for such addresses, never fetch.
 */
export async function safeGet(
  url: string,
  { headers = {}, timeoutMs = TEN_SECONDS }: SafeGetOptions = {},
): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const target = new URL(url);
    checkIpAddress(target);
    const { response, latencyMs } = await send(target, headers, signal);
    // Read before the body, because the connection may close after it.
    const certificate = (response.socket as TLSSocket).getPeerCertificate();
    return {
      status: response.statusCode!,
      headers: response.headers,
      body: await readBody(response),
      latencyMs,
      certificateExpiresAt: new Date(certificate.valid_to),
    };
  } catch (error) {
    if (error instanceof SafeGetError) {
      throw error;
    }
    throw new SafeGetError(signal.aborted ? 'TIMEOUT' : 'UNREACHABLE', {
      cause: error,
    });
  }
}

export interface PlainHttpAnswer {
  status: number;
  location?: string;
}

/**
 * Asks an http address, without encryption, so never send a secret with it.
 * As safe as safeGet. Returns null if nothing answers.
 */
export async function askPlainHttp(
  url: string,
  timeoutMs = TEN_SECONDS,
): Promise<PlainHttpAnswer | null> {
  try {
    const target = new URL(url);
    checkIpAddress(target);
    return await new Promise((resolve, reject) => {
      requestHttp(target, {
        signal: AbortSignal.timeout(timeoutMs),
        lookup: lookupPublic,
        agent: false,
        headers: { 'User-Agent': 'Panga' },
      })
        .on('response', (response) => {
          resolve({
            status: response.statusCode!,
            location: response.headers.location,
          });
          response.destroy(); // we don't need the body
        })
        .on('error', reject)
        .end();
    });
  } catch {
    return null;
  }
}
