import { randomBytes } from 'node:crypto';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import {
  safeGet,
  SafeGetError,
  type SafeGetFailure,
  type SafeResponse,
} from '../common/safe-get.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApisService } from './apis.service.js';

const FAILURES: Record<SafeGetFailure, string> = {
  BLOCKED_ADDRESS: 'This host points to a private address',
  TIMEOUT: 'Your server took too long to answer',
  TOO_LARGE: 'The file is too large. It should contain only the code',
  UNREACHABLE: 'Could not connect. Check the address and its https certificate',
};

/** Says what is wrong with the reply, or returns null if the code is there. */
function findProblem({ status, body }: SafeResponse, code: string) {
  if (status === 404) {
    return 'File not found';
  }
  if (status === 401 || status === 403) {
    return 'The file must be public, but your server refused access';
  }
  if (status >= 300 && status < 400) {
    return 'The file must not redirect to another address';
  }
  if (status !== 200) {
    return `Your server answered with status ${status}`;
  }
  return body.trim() === code ? null : 'The file has the wrong content';
}

// Verified once per host, for all of a workspace's APIs on that host.
@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apis: ApisService,
    private readonly audit: AuditService,
  ) {}

  /** Returns the code for an API's host, creating it the first time. */
  async get(workspaceId: string, apiId: string) {
    const { baseUrl } = await this.apis.get(workspaceId, apiId);
    const { host } = new URL(baseUrl);

    // Creates the row, or does nothing if there is one. Unlike upsert, this is
    // safe when two people ask at once.
    await this.prisma.hostVerification.createMany({
      data: {
        workspaceId,
        host,
        code: `panga-${randomBytes(32).toString('base64url')}`,
      },
      skipDuplicates: true,
    });
    const { code, verifiedAt } =
      await this.prisma.hostVerification.findUniqueOrThrow({
        where: { workspaceId_host: { workspaceId, host } },
      });
    return {
      host,
      fileUrl: `https://${host}/.well-known/panga-verification.txt`,
      code,
      verifiedAt,
    };
  }

  async verify(workspaceId: string, apiId: string) {
    const verification = await this.get(workspaceId, apiId);
    if (verification.verifiedAt) {
      return verification;
    }

    const { host, fileUrl, code } = verification;
    const problem = await this.checkFile(fileUrl, code);
    if (problem) {
      throw new UnprocessableEntityException(problem);
    }

    const verifiedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hostVerification.updateMany({
        where: { workspaceId, host, verifiedAt: null },
        data: { verifiedAt },
      });
      // 0 when someone else verified it at the same moment.
      if (count > 0) {
        await this.audit.record(tx, {
          workspaceId,
          action: 'HOST_VERIFIED',
          targetId: apiId,
          details: { host },
        });
      }
    });
    return { ...verification, verifiedAt };
  }

  private async checkFile(fileUrl: string, code: string) {
    try {
      return findProblem(await safeGet(fileUrl), code);
    } catch (error) {
      if (error instanceof SafeGetError) {
        return FAILURES[error.reason];
      }
      throw error;
    }
  }
}
