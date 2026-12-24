import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { downloadFile } from '../common/download-file.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApisService } from './apis.service.js';
import { parseOpenApi, type ParsedEndpoint } from './openapi-parser.js';

const toFilter = ({ method, path }: ParsedEndpoint) => ({ method, path });

/** Compares the saved endpoints with the ones in a new file. */
function findChanges(saved: ParsedEndpoint[], next: ParsedEndpoint[]) {
  const key = ({ method, path }: ParsedEndpoint) => `${method} ${path}`;
  const savedByKey = new Map(saved.map((item) => [key(item), item]));
  const nextKeys = new Set(next.map(key));

  return {
    added: next.filter((item) => !savedByKey.has(key(item))),
    removed: saved.filter((item) => !nextKeys.has(key(item))),
    changed: next.filter((item) => {
      const before = savedByKey.get(key(item));
      return before && before.requiresAuth !== item.requiresAuth;
    }),
  };
}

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

  /**
   * Updates an API's endpoints to match an OpenAPI file, and returns what
   * changed. Endpoints that are still there keep their id.
   */
  async importFile(workspaceId: string, apiId: string, text: string) {
    // Before touching the database, so a broken file changes nothing.
    const endpoints = parseOpenApi(text);

    return this.prisma.$transaction(async (tx) => {
      // Locks the API, so two uploads at once can't mix their endpoints.
      const found = await tx.$queryRaw<unknown[]>`
        SELECT id FROM apis
        WHERE id = ${apiId}::uuid AND workspace_id = ${workspaceId}::uuid
        FOR UPDATE`;
      if (found.length === 0) {
        throw new NotFoundException('API not found');
      }

      const saved = await tx.apiEndpoint.findMany({
        where: { apiId },
        select: { method: true, path: true, requiresAuth: true },
        orderBy: [{ path: 'asc' }, { method: 'asc' }],
      });
      const changes = findChanges(saved, endpoints);
      const { added, removed, changed } = changes;

      await tx.apiEndpoint.deleteMany({
        where: { apiId, OR: removed.map(toFilter) },
      });
      await tx.apiEndpoint.createMany({
        data: added.map((endpoint) => ({ ...endpoint, apiId })),
      });
      // One query for each new value, however many endpoints changed.
      for (const requiresAuth of [true, false]) {
        const group = changed.filter(
          (item) => item.requiresAuth === requiresAuth,
        );
        await tx.apiEndpoint.updateMany({
          where: { apiId, OR: group.map(toFilter) },
          data: { requiresAuth },
        });
      }
      await this.audit.record(tx, {
        workspaceId,
        action: 'OPENAPI_IMPORTED',
        targetId: apiId,
        details: changes,
      });
      return changes;
    });
  }
}
