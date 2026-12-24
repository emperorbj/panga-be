import type {
  FindingChange,
  FindingStatus,
  HttpMethod,
  Prisma,
} from '../generated/prisma/client.js';
import type { RuleResults } from './rules.js';

interface Checked {
  scanId: string;
  apiId: string;
  method: HttpMethod;
  /** Or WHOLE_API. */
  path: string;
}

/** Saves what a scan saw, and compares it with the findings we know. */
export async function trackFindings(
  tx: Prisma.TransactionClient,
  { scanId, apiId, method, path }: Checked,
  { found, notThere }: RuleResults,
): Promise<void> {
  await tx.scanFinding.createMany({
    data: found.map((finding) => ({ scanId, method, path, ...finding })),
  });

  // Locks them, so a user can't change a status while we decide.
  const known = await tx.$queryRaw<
    { id: string; rule: string; status: FindingStatus }[]
  >`
    SELECT id, rule, status FROM findings
    WHERE api_id = ${apiId}::uuid
      AND method = ${method}::"HttpMethod" AND path = ${path}
    FOR UPDATE`;

  const now = new Date();
  const changes: { findingId: string; change: FindingChange }[] = [];

  for (const { rule, evidence } of found) {
    const finding = known.find((item) => item.rule === rule);
    if (!finding) {
      const { id } = await tx.finding.create({
        data: {
          apiId,
          method,
          path,
          rule,
          evidence,
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
      changes.push({ findingId: id, change: 'NEW' });
      continue;
    }

    const isBack = finding.status === 'FIXED';
    await tx.finding.update({
      where: { id: finding.id },
      data: { evidence, lastSeenAt: now, ...(isBack && { status: 'OPEN' }) },
    });
    if (isBack) {
      changes.push({ findingId: finding.id, change: 'REOPENED' });
    }
  }

  // An accepted risk stays accepted until a user changes it.
  const fixed = known.filter(
    ({ rule, status }) =>
      notThere.includes(rule) &&
      (status === 'OPEN' || status === 'ACKNOWLEDGED'),
  );
  await tx.finding.updateMany({
    where: { id: { in: fixed.map(({ id }) => id) } },
    data: { status: 'FIXED', statusReason: null },
  });
  for (const { id } of fixed) {
    changes.push({ findingId: id, change: 'FIXED' });
  }

  await tx.scanChange.createMany({
    data: changes.map((change) => ({ scanId, ...change })),
  });
}
