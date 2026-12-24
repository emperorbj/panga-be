import { randomBytes } from 'node:crypto';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { downloadFile } from '../common/download-file.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApisService } from './apis.service.js';
import { getVerificationUrl } from './is-host-verified.js';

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
      fileUrl: getVerificationUrl(host),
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
    const content = await downloadFile(fileUrl);
    if (content.trim() !== code) {
      throw new UnprocessableEntityException('The file has the wrong content');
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
}
