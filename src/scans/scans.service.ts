import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { isHostVerified } from '../apis/is-host-verified.js';
import { AuditService } from '../audit/audit.service.js';
import type { ScanFinding } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FindingDto } from './dto/scan.dto.js';
import { RULES, SEVERITIES } from './rules.js';
import { SCAN_QUEUE, type ScanJob } from './scan-queue.js';

const FIVE_SECONDS = 5000;
const HISTORY_LENGTH = 50;

const RULES_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

/** Adds the rule's own texts to a saved finding. */
function toFindingDto({ rule: id, ...finding }: ScanFinding): FindingDto[] {
  const rule = RULES_BY_ID.get(id);
  if (!rule) {
    return []; // we no longer have this rule
  }
  const { severity, title, advice, owasp } = rule;
  const { method, path, evidence } = finding;
  return [{ rule: id, severity, title, method, path, evidence, advice, owasp }];
}

@Injectable()
export class ScansService {
  private readonly logger = new Logger(ScansService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @InjectQueue(SCAN_QUEUE) private readonly queue: Queue<ScanJob>,
  ) {}

  /** Saves a new scan and puts it in the queue for the worker. */
  async start(workspaceId: string, apiId: string) {
    const { scan, isNew } = await this.findOrCreate(workspaceId, apiId);

    try {
      await this.addToQueue(scan.id);
    } catch (error) {
      this.logger.error('Could not add a scan to the queue', error);
      if (isNew) {
        await this.prisma.scan.update({
          where: { id: scan.id },
          data: {
            status: 'FAILED',
            problem: 'INTERNAL_ERROR',
            finishedAt: new Date(),
          },
        });
      }
      throw new ServiceUnavailableException(
        'Scans are not available right now. Try again in a few minutes',
      );
    }

    if (!isNew) {
      throw new ConflictException('This API is already being scanned');
    }
    return scan;
  }

  /** Returns an API's latest scans, newest first. */
  async list(workspaceId: string, apiId: string) {
    const api = await this.prisma.api.findUnique({
      where: { id: apiId, workspaceId },
      select: {
        scans: {
          omit: { apiId: true },
          orderBy: { createdAt: 'desc' },
          take: HISTORY_LENGTH,
        },
      },
    });
    if (!api) {
      throw new NotFoundException('API not found');
    }
    return api.scans;
  }

  /** Returns one scan with its findings and the result for every endpoint. */
  async get(workspaceId: string, apiId: string, scanId: string) {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId, apiId, api: { workspaceId } },
      omit: { apiId: true },
      include: {
        results: {
          omit: { scanId: true },
          orderBy: [{ path: 'asc' }, { method: 'asc' }],
        },
        findings: { orderBy: [{ path: 'asc' }, { method: 'asc' }] },
      },
    });
    if (!scan) {
      throw new NotFoundException('Scan not found');
    }
    const findings = scan.findings
      .flatMap(toFindingDto)
      .sort(
        (a, b) =>
          SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity),
      );
    return { ...scan, findings };
  }

  private findOrCreate(workspaceId: string, apiId: string) {
    return this.prisma.$transaction(async (tx) => {
      // Locks the API, so two clicks at once can't start two scans.
      const [api] = await tx.$queryRaw<{ baseUrl: string }[]>`
        SELECT base_url AS "baseUrl" FROM apis
        WHERE id = ${apiId}::uuid AND workspace_id = ${workspaceId}::uuid
        FOR UPDATE`;
      if (!api) {
        throw new NotFoundException('API not found');
      }
      if (!(await isHostVerified(tx, { workspaceId, baseUrl: api.baseUrl }))) {
        throw new UnprocessableEntityException(
          'Verify that you own this host before scanning it',
        );
      }

      const unfinished = await tx.scan.findFirst({
        where: { apiId, finishedAt: null },
        omit: { apiId: true },
      });
      if (unfinished) {
        return { scan: unfinished, isNew: false };
      }

      const scan = await tx.scan.create({
        data: { apiId },
        omit: { apiId: true },
      });
      await this.audit.record(tx, {
        workspaceId,
        action: 'SCAN_STARTED',
        targetId: apiId,
        details: { scanId: scan.id },
      });
      return { scan, isNew: true };
    });
  }

  /**
   * Does nothing if the scan is already in the queue. If Redis lost it, this
   * puts it back, so an unfinished scan can't block an API forever.
   */
  private async addToQueue(scanId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    // While Redis is down, add() waits for it to come back.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('Redis did not answer')),
        FIVE_SECONDS,
      );
    });
    try {
      await Promise.race([
        this.queue.add('scan', { scanId }, { jobId: scanId }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
