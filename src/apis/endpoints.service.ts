import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { downloadFile } from '../common/download-file.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApisService } from './apis.service.js';
import { parseOpenApi } from './openapi-parser.js';

@Injectable()
export class EndpointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apis: ApisService,
    private readonly audit: AuditService,
  ) {}

  async list(workspaceId: string, apiId: string) {
    await this.apis.get(workspaceId, apiId); // 404 if it isn't theirs

    return this.prisma.apiEndpoint.findMany({
      where: { apiId },
      select: { id: true, method: true, path: true, requiresAuth: true },
      orderBy: [{ path: 'asc' }, { method: 'asc' }],
    });
  }

  /** Like importFile, but downloads the file from a public address. */
  async importLink(workspaceId: string, apiId: string, url: string) {
    await this.apis.get(workspaceId, apiId); // 404 before we visit anything

    return this.importFile(workspaceId, apiId, await downloadFile(url));
  }

  /** Replaces an API's endpoints with the ones in an OpenAPI file. */
  async importFile(workspaceId: string, apiId: string, text: string) {
    // Before touching the database, so a broken file changes nothing.
    const endpoints = parseOpenApi(text);

    await this.prisma.$transaction(async (tx) => {
      // Locks the API, so two uploads at once can't mix their endpoints.
      const found = await tx.$queryRaw<unknown[]>`
        SELECT id FROM apis
        WHERE id = ${apiId}::uuid AND workspace_id = ${workspaceId}::uuid
        FOR UPDATE`;
      if (found.length === 0) {
        throw new NotFoundException('API not found');
      }

      await tx.apiEndpoint.deleteMany({ where: { apiId } });
      await tx.apiEndpoint.createMany({
        data: endpoints.map((endpoint) => ({ ...endpoint, apiId })),
      });
      await this.audit.record(tx, {
        workspaceId,
        action: 'OPENAPI_IMPORTED',
        targetId: apiId,
        details: { endpoints: endpoints.length },
      });
    });
    return this.list(workspaceId, apiId);
  }
}
