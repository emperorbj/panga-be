import type { Prisma } from '../generated/prisma/client.js';
import { RULES_BY_ID } from './describe-finding.js';
import type { Severity } from './rules.js';

const POINTS: Record<Severity, number> = {
  CRITICAL: 25,
  HIGH: 15,
  MEDIUM: 5,
  LOW: 2,
  INFO: 0,
};

/** From 100 (no problems) down to 0. Takes the rule of each finding. */
export function calculateScore(rules: string[]): number {
  let lost = 0;
  for (const id of rules) {
    const rule = RULES_BY_ID.get(id);
    lost += rule ? POINTS[rule.severity] : 0; // or we no longer have it
  }
  return Math.max(0, 100 - lost);
}

/** The score right now. Fixed findings and accepted risks don't count. */
export async function getScore(
  prisma: Prisma.TransactionClient,
  apiId: string,
): Promise<number> {
  const findings = await prisma.finding.findMany({
    where: { apiId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
    select: { rule: true },
  });
  return calculateScore(findings.map(({ rule }) => rule));
}
