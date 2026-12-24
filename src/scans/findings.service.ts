import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Finding } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  bySeverity,
  describeFinding,
  RULES_BY_ID,
} from './describe-finding.js';
import type {
  ExportFindingsDto,
  FindingFilterDto,
  ScoreDto,
  TrackedFindingDto,
  UpdateFindingDto,
} from './dto/finding.dto.js';
import { toCsv, toHtml } from './export-findings.js';
import { getScore } from './score.js';

const TREND_LENGTH = 50;

function toDto(finding: Finding): TrackedFindingDto[] {
  const { id, status, statusReason, firstSeenAt, lastSeenAt } = finding;
  return describeFinding(finding).map((texts) => ({
    id,
    status,
    statusReason,
    ...texts,
    firstSeenAt,
    lastSeenAt,
  }));
}

@Injectable()
export class FindingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Returns an API's findings, most serious first. */
  async list(
    workspaceId: string,
    apiId: string,
    filter: FindingFilterDto,
  ): Promise<TrackedFindingDto[]> {
    return (await this.find(workspaceId, apiId, filter)).findings;
  }

  /** Returns the same findings as list(), as the text of a file. */
  async export(
    workspaceId: string,
    apiId: string,
    { format, ...filter }: ExportFindingsDto,
  ): Promise<string> {
    const { name, findings } = await this.find(workspaceId, apiId, filter);
    switch (format) {
      case 'json':
        return JSON.stringify(findings, null, 2);
      case 'csv':
        return toCsv(findings);
      case 'html':
        return toHtml(name, findings, new Date());
    }
  }

  private async find(
    workspaceId: string,
    apiId: string,
    { status, severity }: FindingFilterDto,
  ): Promise<{ name: string; findings: TrackedFindingDto[] }> {
    // The severity is in the code, so look for the rules that have it.
    const rules = [...RULES_BY_ID.values()].filter(
      (rule) => !severity || rule.severity === severity,
    );
    const api = await this.prisma.api.findUnique({
      where: { id: apiId, workspaceId },
      select: {
        name: true,
        findings: {
          where: { status, rule: { in: rules.map(({ id }) => id) } },
          orderBy: [{ path: 'asc' }, { method: 'asc' }, { rule: 'asc' }],
        },
      },
    });
    if (!api) {
      throw new NotFoundException('API not found');
    }
    return {
      name: api.name,
      findings: api.findings.flatMap(toDto).sort(bySeverity),
    };
  }

  /** Saves what a user decided about a finding. */
  async update(
    workspaceId: string,
    apiId: string,
    findingId: string,
    { status, reason: text }: UpdateFindingDto,
  ): Promise<TrackedFindingDto> {
    const reason = text ?? null;
    const where = {
      id: findingId,
      apiId,
      api: { workspaceId },
      rule: { in: [...RULES_BY_ID.keys()] }, // not one we no longer have
    };

    const finding = await this.prisma.$transaction(async (tx) => {
      // In one query, so a scan can't fix it between a check and the change.
      const { count } = await tx.finding.updateMany({
        where: { ...where, status: { not: 'FIXED' } },
        data: { status, statusReason: reason },
      });
      const saved = await tx.finding.findUnique({ where });
      if (!saved) {
        throw new NotFoundException('Finding not found');
      }
      if (count === 0) {
        throw new ConflictException('This finding is already fixed');
      }
      const { method, path, rule } = saved;
      await this.audit.record(tx, {
        workspaceId,
        action: 'FINDING_STATUS_CHANGED',
        targetId: apiId,
        details: { findingId, method, path, rule, status, reason },
      });
      return saved;
    });

    return toDto(finding)[0];
  }

  /** Returns the score right now, and after each of the latest scans. */
  async getScore(workspaceId: string, apiId: string): Promise<ScoreDto> {
    const api = await this.prisma.api.findUnique({
      where: { id: apiId, workspaceId },
      select: {
        scans: {
          where: { score: { not: null } },
          orderBy: { createdAt: 'desc' },
          take: TREND_LENGTH,
        },
      },
    });
    if (!api) {
      throw new NotFoundException('API not found');
    }

    const trend = api.scans.map((scan) => ({
      scanId: scan.id,
      // These are always saved together.
      score: scan.score!,
      checkedEndpoints: scan.checkedEndpoints!,
      totalEndpoints: scan.totalEndpoints!,
      finishedAt: scan.finishedAt!,
    }));
    return {
      score: trend.length > 0 ? await getScore(this.prisma, apiId) : null,
      trend,
    };
  }
}
