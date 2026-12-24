import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { CredentialCipher } from '../apis/credential-cipher.js';
import { safeGet, SafeGetError } from '../common/safe-get.js';
import type {
  Api,
  ApiEndpoint,
  ScanProblem,
  ScanResult,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MAX_ENDPOINTS = 200;
const PAUSE_MS = 500; // at most 2 requests per second
const WAKE_UP_TIMEOUT_MS = 60_000;
const MAX_FAILURES_IN_A_ROW = 5;

interface Answer {
  statusCode?: number;
  latencyMs?: number;
  certificateExpiresAt?: Date;
  problem?: ScanProblem;
}

async function call(
  url: string,
  options: Parameters<typeof safeGet>[1],
): Promise<Answer> {
  try {
    const { status, latencyMs, certificateExpiresAt } = await safeGet(
      url,
      options,
    );
    return { statusCode: status, latencyMs, certificateExpiresAt };
  } catch (error) {
    if (error instanceof SafeGetError) {
      return { problem: error.reason };
    }
    throw error;
  }
}

/** Calls an address, and takes at least as long as the pause. */
async function callSlowly(
  url: string,
  options: Parameters<typeof safeGet>[1],
): Promise<Answer> {
  const [answer] = await Promise.all([call(url, options), sleep(PAUSE_MS)]);
  return answer;
}

// A response that is too large is still an answer: the server is up.
const isDown = ({ problem }: Answer) =>
  problem !== undefined && problem !== 'TOO_LARGE';

function findSkipReason({ method, path }: ApiEndpoint): ScanProblem | null {
  if (method !== 'GET') {
    return 'NOT_GET';
  }
  return path.includes('{') ? 'NEEDS_PATH_VALUE' : null;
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

    if (!(await this.isVerified(api))) {
      return this.finish(scanId, 'HOST_NOT_VERIFIED');
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { status: 'RUNNING', startedAt: scan.startedAt ?? new Date() },
    });

    // Free hosting often sleeps, and the first request wakes it up.
    const wakeUp = await callSlowly(api.baseUrl, {
      timeoutMs: WAKE_UP_TIMEOUT_MS,
    });
    if (isDown(wakeUp)) {
      return this.finish(scanId, wakeUp.problem);
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { certificateExpiresAt: wakeUp.certificateExpiresAt },
    });

    const toCall = await this.saveSkipped(scanId, api.endpoints, results);
    const credential = this.credentialHeaders(api);
    let failuresInARow = 0;
    for (const { method, path, requiresAuth } of toCall) {
      const answer = await callSlowly(api.baseUrl + path, {
        headers: requiresAuth ? credential : {},
      });
      const { statusCode, latencyMs, problem } = answer;
      await this.prisma.scanResult.create({
        data: { scanId, method, path, statusCode, latencyMs, problem },
      });

      failuresInARow = isDown(answer) ? failuresInARow + 1 : 0;
      if (failuresInARow === MAX_FAILURES_IN_A_ROW) {
        return this.finish(scanId, problem);
      }
    }
    await this.finish(scanId);
  }

  private async isVerified({ workspaceId, baseUrl }: Api): Promise<boolean> {
    const { host } = new URL(baseUrl);
    const verification = await this.prisma.hostVerification.findUnique({
      where: { workspaceId_host: { workspaceId, host } },
    });
    return Boolean(verification?.verifiedAt);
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

  private credentialHeaders(api: Api): Record<string, string> {
    if (!api.credentialEncrypted) {
      return {};
    }
    const secret = this.cipher.decrypt(api.credentialEncrypted, api.id);
    return api.credentialHeader
      ? { [api.credentialHeader]: secret }
      : { Authorization: `Bearer ${secret}` };
  }

  private async finish(scanId: string, problem?: ScanProblem): Promise<void> {
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        status: problem ? 'FAILED' : 'COMPLETED',
        problem,
        finishedAt: new Date(),
      },
    });
  }
}
