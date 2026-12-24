import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { CredentialCipher } from '../apis/credential-cipher.js';
import {
  getVerificationUrl,
  isHostVerified,
} from '../apis/is-host-verified.js';
import { fillPath } from '../apis/path-values.js';
import { askPlainHttp, safeGet, SafeGetError } from '../common/safe-get.js';
import type {
  Api,
  ApiEndpoint,
  ScanProblem,
  ScanResult,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  OTHER_WEBSITE,
  runApiRules,
  WHOLE_API,
  type ApiAnswers,
} from './api-rules.js';
import { findPrivateData } from './private-data.js';
import {
  isSuccess,
  runRules,
  type Answer,
  type Exchange,
  type RuleResults,
} from './rules.js';
import { getScore } from './score.js';
import { trackFindings } from './track-findings.js';

const MAX_ENDPOINTS = 200;
const PAUSE_MS = 500; // at most 2 requests per second
const WAKE_UP_TIMEOUT_MS = 60_000;
const MAX_FAILURES_IN_A_ROW = 5;

async function call(
  url: string,
  options: Parameters<typeof safeGet>[1],
): Promise<Answer> {
  try {
    const { status, headers, body, latencyMs, certificateExpiresAt } =
      await safeGet(url, options);
    return {
      statusCode: status,
      headers,
      latencyMs,
      certificateExpiresAt,
      // The body itself goes no further than this.
      privateData: findPrivateData(body),
    };
  } catch (error) {
    if (error instanceof SafeGetError) {
      return { problem: error.reason, statusCode: error.status };
    }
    throw error;
  }
}

/** Waits for a request, and at least as long as the pause. */
async function slowly<T>(request: Promise<T>): Promise<T> {
  const [answer] = await Promise.all([request, sleep(PAUSE_MS)]);
  return answer;
}

const callSlowly = (url: string, options: Parameters<typeof safeGet>[1]) =>
  slowly(call(url, options));

// A response that is too large is still an answer: the server is up.
const isDown = ({ problem }: Answer) =>
  problem !== undefined && problem !== 'TOO_LARGE';

const toRealPath = ({ path, pathValues }: ApiEndpoint) =>
  fillPath(path, (pathValues ?? {}) as Record<string, string>);

function findSkipReason(endpoint: ApiEndpoint): ScanProblem | null {
  if (endpoint.method !== 'GET') {
    return 'NOT_GET';
  }
  return toRealPath(endpoint).includes('{') ? 'NEEDS_PATH_VALUE' : null;
}

interface KeyHeaders {
  real: Record<string, string>;
  madeUp: Record<string, string>;
}

/**
 * Asks an endpoint for data. If it needs a login, also asks without a key and
 * with a made-up one, which it should refuse.
 */
async function ask(
  url: string,
  requiresAuth: boolean,
  keys: KeyHeaders | null,
): Promise<Exchange> {
  if (!requiresAuth || !keys) {
    const answer = await callSlowly(url, {});
    return { requiresAuth, normal: answer, withoutKey: answer };
  }

  const normal = await callSlowly(url, { headers: keys.real });
  if (isDown(normal)) {
    return { requiresAuth, normal };
  }
  return {
    requiresAuth,
    normal,
    withoutKey: await callSlowly(url, {}),
    withWrongKey: await callSlowly(url, { headers: keys.madeUp }),
  };
}

/** Asks an endpoint that works two more things. Never sends the saved key. */
async function askAboutApi(
  url: string,
  headers: ApiAnswers['headers'],
): Promise<ApiAnswers> {
  const fromOtherWebsite = await callSlowly(url, {
    headers: { Origin: OTHER_WEBSITE },
  });
  // On another port, plain http may be a different program.
  const plainHttp = new URL(url).port
    ? undefined
    : await slowly(askPlainHttp(url.replace('https:', 'http:')));
  return { headers, fromOtherWebsite, plainHttp };
}

@Injectable()
export class ScanRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cipher: CredentialCipher,
  ) {}

  /** Runs a scan, or continues one that was interrupted. */
  async run(scanId: string): Promise<void> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: {
        results: true,
        api: {
          include: {
            endpoints: { orderBy: [{ path: 'asc' }, { method: 'asc' }] },
          },
        },
      },
    });
    // The API was deleted, or the scan has already finished.
    if (!scan || scan.finishedAt) {
      return;
    }
    const { api, results } = scan;

    if (!(await isHostVerified(this.prisma, api))) {
      return this.fail(scanId, 'HOST_NOT_VERIFIED');
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { status: 'RUNNING', startedAt: scan.startedAt ?? new Date() },
    });

    if (scan.trigger === 'SCHEDULED') {
      const problem = await this.checkVerificationFile(api);
      if (problem) {
        return this.fail(scanId, problem);
      }
    }

    // Free hosting often sleeps, and the first request wakes it up.
    const wakeUp = await callSlowly(api.baseUrl, {
      timeoutMs: WAKE_UP_TIMEOUT_MS,
    });
    if (isDown(wakeUp)) {
      return this.fail(scanId, wakeUp.problem);
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { certificateExpiresAt: wakeUp.certificateExpiresAt },
    });

    const toCall = await this.saveSkipped(scanId, api.endpoints, results);
    const keys = this.keyHeaders(api);
    let failuresInARow = 0;
    let working: { url: string; headers: ApiAnswers['headers'] } | undefined;
    for (const endpoint of toCall) {
      const { method, path, requiresAuth } = endpoint;
      const url = api.baseUrl + toRealPath(endpoint);
      const exchange = await ask(url, requiresAuth, keys);

      const { statusCode, latencyMs, problem } = exchange.normal;
      const results = runRules(exchange);
      await this.prisma.$transaction(async (tx) => {
        await tx.scanResult.create({
          data: { scanId, method, path, statusCode, latencyMs, problem },
        });
        await trackFindings(
          tx,
          { scanId, apiId: api.id, method, path },
          results,
        );
      });

      const { headers } = exchange.normal;
      if (!working && headers && isSuccess(exchange.normal)) {
        working = { url, headers };
      }

      failuresInARow = isDown(exchange.normal) ? failuresInARow + 1 : 0;
      if (failuresInARow === MAX_FAILURES_IN_A_ROW) {
        return this.fail(scanId, problem);
      }
    }

    const aboutApi = working
      ? runApiRules(await askAboutApi(working.url, working.headers))
      : { found: [], notThere: [] };
    await this.complete(scanId, api.id, aboutApi);
  }

  /** Reads the file again, in case the host has a new owner. */
  private async checkVerificationFile({
    workspaceId,
    baseUrl,
  }: Api): Promise<ScanProblem | null> {
    const { host } = new URL(baseUrl);
    const { code } = await this.prisma.hostVerification.findUniqueOrThrow({
      where: { workspaceId_host: { workspaceId, host } },
    });
    try {
      const { status, body } = await slowly(
        safeGet(getVerificationUrl(host), { timeoutMs: WAKE_UP_TIMEOUT_MS }),
      );
      return status === 200 && body.trim() === code
        ? null
        : 'HOST_NOT_VERIFIED';
    } catch (error) {
      if (error instanceof SafeGetError) {
        return error.reason;
      }
      throw error;
    }
  }

  /** Saves the endpoints we won't call, and returns the ones we will. */
  private async saveSkipped(
    scanId: string,
    endpoints: ApiEndpoint[],
    results: ScanResult[],
  ): Promise<ApiEndpoint[]> {
    const done = new Set(results.map((item) => `${item.method} ${item.path}`));
    const remaining = endpoints.filter(
      (item) => !done.has(`${item.method} ${item.path}`),
    );
    const callable = remaining.filter((item) => !findSkipReason(item));
    const toCall = new Set(callable.slice(0, MAX_ENDPOINTS));

    await this.prisma.scanResult.createMany({
      data: remaining
        .filter((item) => !toCall.has(item))
        .map((item) => ({
          scanId,
          method: item.method,
          path: item.path,
          problem: findSkipReason(item) ?? 'LIMIT_REACHED',
        })),
    });
    return [...toCall];
  }

  /** The headers for the saved key and for a made-up one, or null. */
  private keyHeaders(api: Api): KeyHeaders | null {
    if (!api.credentialEncrypted) {
      return null;
    }
    const toHeaders = (key: string): Record<string, string> =>
      api.credentialHeader
        ? { [api.credentialHeader]: key }
        : { Authorization: `Bearer ${key}` };
    return {
      real: toHeaders(this.cipher.decrypt(api.credentialEncrypted, api.id)),
      madeUp: toHeaders(`panga-made-up-${randomBytes(16).toString('hex')}`),
    };
  }

  private async fail(scanId: string, problem?: ScanProblem): Promise<void> {
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { status: 'FAILED', problem, finishedAt: new Date() },
    });
  }

  /** All in one transaction, so a crash can't make us do half of it twice. */
  private async complete(
    scanId: string,
    apiId: string,
    aboutApi: RuleResults,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await trackFindings(
        tx,
        { scanId, apiId, method: 'GET', path: WHOLE_API },
        aboutApi,
      );
      await tx.scan.update({
        where: { id: scanId },
        data: {
          status: 'COMPLETED',
          finishedAt: new Date(),
          score: await getScore(tx, apiId),
          checkedEndpoints: await tx.scanResult.count({
            where: { scanId, statusCode: { not: null } },
          }),
          totalEndpoints: await tx.scanResult.count({ where: { scanId } }),
        },
      });
    });
  }
}
