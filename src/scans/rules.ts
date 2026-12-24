import type { ScanProblem } from '../generated/prisma/client.js';
import type { PrivateData } from './private-data.js';

/** From most to least serious. */
export const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'INFO'] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Answer {
  statusCode?: number;
  latencyMs?: number;
  certificateExpiresAt?: Date;
  privateData?: PrivateData;
  problem?: ScanProblem;
}

/** Everything we asked one endpoint. */
export interface Exchange {
  requiresAuth: boolean;
  /** With the saved key, if the endpoint needs a login and there is one. */
  normal: Answer;
  withoutKey?: Answer;
  withWrongKey?: Answer;
}

interface Rule {
  id: string;
  severity: Severity;
  title: string;
  advice: string;
  /** The matching entry in the OWASP API Security Top 10. */
  owasp: string;
  /** Returns what we saw, with private data hidden, or null if all is well. */
  check(exchange: Exchange): string | null;
}

const BROKEN_LOGIN = 'API2:2023 Broken Authentication';
const EXPOSED_DATA = 'API3:2023 Broken Object Property Level Authorization';
const MISCONFIGURED = 'API8:2023 Security Misconfiguration';

const isSuccess = (answer?: Answer) =>
  answer?.statusCode !== undefined &&
  answer.statusCode >= 200 &&
  answer.statusCode < 300;

function findData(
  kind: keyof PrivateData,
  answers: (Answer | undefined)[],
): string | null {
  const match = answers
    .map((answer) => answer?.privateData?.[kind])
    .find(Boolean);
  return match ? `${match.count} found, for example ${match.example}` : null;
}

const findAnywhere =
  (kind: keyof PrivateData) =>
  ({ normal, withoutKey, withWrongKey }: Exchange) =>
    findData(kind, [normal, withoutKey, withWrongKey]);

const findPublicPersonalData = ({ withoutKey }: Exchange) =>
  isSuccess(withoutKey) ? findData('personal', [withoutKey]) : null;

/** To add a check, add it to this list. Never reuse or rename an id. */
export const RULES: Rule[] = [
  {
    id: 'AUTH_NOT_ENFORCED',
    severity: 'CRITICAL',
    title: 'Answers without a login',
    advice:
      'Check the key or token before returning any data. If this endpoint is meant to be public, correct the OpenAPI file.',
    owasp: BROKEN_LOGIN,
    check: ({ requiresAuth, withoutKey }) =>
      requiresAuth && isSuccess(withoutKey)
        ? `Returned ${withoutKey?.statusCode} without a key`
        : null,
  },
  {
    id: 'ANY_KEY_ACCEPTED',
    severity: 'CRITICAL',
    title: 'Accepts a made-up key',
    advice:
      'Check that the key or token is a real one, not only that there is one.',
    owasp: BROKEN_LOGIN,
    check: ({ withoutKey, withWrongKey }) =>
      isSuccess(withWrongKey) && !isSuccess(withoutKey)
        ? `Returned ${withWrongKey?.statusCode} with a made-up key`
        : null,
  },
  {
    id: 'AUTH_CRASH',
    severity: 'MEDIUM',
    title: 'Crashes instead of refusing',
    advice: 'Answer 401 when the key or token is missing or wrong.',
    owasp: BROKEN_LOGIN,
    check: ({ normal, withoutKey, withWrongKey }) => {
      // An endpoint that always crashes doesn't have a login problem.
      if (normal.statusCode === undefined || normal.statusCode >= 500) {
        return null;
      }
      if (withoutKey?.statusCode === 500) {
        return 'Returned 500 without a key';
      }
      return withWrongKey?.statusCode === 500
        ? 'Returned 500 with a made-up key'
        : null;
    },
  },
  {
    id: 'SECRET_EXPOSED',
    severity: 'CRITICAL',
    title: 'Secret key in the response',
    advice:
      'Replace this key now, because it may have been copied. Then remove it from the response.',
    owasp: EXPOSED_DATA,
    check: findAnywhere('secret'),
  },
  {
    id: 'PASSWORD_EXPOSED',
    severity: 'HIGH',
    title: 'Password in the response',
    advice:
      'Return only the fields the client needs. Never return passwords, even hashed ones.',
    owasp: EXPOSED_DATA,
    check: findAnywhere('password'),
  },
  {
    id: 'TOKEN_EXPOSED',
    severity: 'HIGH',
    title: 'Login token in the response',
    advice:
      'Remove the token from the response. Anyone who copies it can act as that user until it expires.',
    owasp: EXPOSED_DATA,
    check: findAnywhere('token'),
  },
  {
    id: 'STACK_TRACE_EXPOSED',
    severity: 'MEDIUM',
    title: 'Code details in the response',
    advice:
      'Return a short error message and keep the details in your own logs.',
    owasp: MISCONFIGURED,
    check: findAnywhere('stackTrace'),
  },
  {
    id: 'PERSONAL_DATA_PUBLIC',
    severity: 'MEDIUM',
    title: 'Personal data that anyone can read',
    advice:
      'Ask for a login, or remove emails and phone numbers from the response.',
    owasp: EXPOSED_DATA,
    check: findPublicPersonalData,
  },
  {
    id: 'PERSONAL_DATA',
    severity: 'INFO',
    title: 'Personal data in the response',
    advice: 'Check that the client really needs these emails or phone numbers.',
    owasp: EXPOSED_DATA,
    check: (exchange) =>
      isSuccess(exchange.normal) && !findPublicPersonalData(exchange)
        ? findData('personal', [exchange.normal])
        : null,
  },
];

/** Runs every rule on one endpoint's answers. */
export function runRules(
  exchange: Exchange,
): { rule: string; evidence: string }[] {
  return RULES.flatMap((rule) => {
    const evidence = rule.check(exchange);
    return evidence ? [{ rule: rule.id, evidence }] : [];
  });
}
