import type { HttpMethod } from '../generated/prisma/client.js';
import { API_RULES } from './api-rules.js';
import { RULES, SEVERITIES, type Rule, type Severity } from './rules.js';

const ALL_RULES: Omit<Rule<never>, 'check'>[] = [...RULES, ...API_RULES];
export const RULES_BY_ID = new Map(ALL_RULES.map((rule) => [rule.id, rule]));

interface SavedFinding {
  rule: string;
  method: HttpMethod;
  path: string;
  evidence: string;
}

/** Adds the rule's own texts. Empty if we no longer have the rule. */
export function describeFinding(finding: SavedFinding) {
  const { rule: id, method, path, evidence } = finding;
  const rule = RULES_BY_ID.get(id);
  if (!rule) {
    return [];
  }
  const { severity, title, advice, owasp } = rule;
  return [{ rule: id, severity, title, method, path, evidence, advice, owasp }];
}

/** For sort(): the most serious first. */
export const bySeverity = (
  a: { severity: Severity },
  b: { severity: Severity },
) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);
