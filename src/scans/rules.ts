import type { IncomingHttpHeaders } from 'node:http';
import type { ScanProblem } from '../generated/prisma/client.js';
import type { PrivateData } from './private-data.js';

/** From most to least serious. */
export const SEVERITIES = [
  'CRITICAL',
  'HIGH',
  'MEDIUM',
  'LOW',
  'INFO',
] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Answer {
  statusCode?: number;
  headers?: IncomingHttpHeaders;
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

/**
 * What we saw, with private data hidden, or why there is nothing to report.
 * NOT_CHECKED means we can't be sure, for example because of a timeout.
 */
export type Outcome = { evidence: string } | 'NOT_THERE' | 'NOT_CHECKED';

/** T is what the rule looks at. */
export interface Rule<T> {
  id: string;
  severity: Severity;
  title: string;
  advice: string;
  /** The matching entry in the OWASP API Security Top 10. */
  owasp: string;
  check(input: T): Outcome;
}

type EndpointRule = Rule<Exchange>;

const BROKEN_LOGIN = 'API2:2023 Broken Authentication';
const EXPOSED_DATA = 'API3:2023 Broken Object Property Level Authorization';
export const MISCONFIGURED = 'API8:2023 Security Misconfiguration';

export const isSuccess = (answer?: Answer) =>
  answer?.statusCode !== undefined &&
  answer.statusCode >= 200 &&
  answer.statusCode < 300;

/** Says no, or at least doesn't give what the real key gives. */
function isRefused(answer: Answer | undefined, normal: Answer): boolean {
  const status = answer?.statusCode;
  if (status === undefined || status === 429) {
    return false; // no answer, or only "too many requests"
  }
  return (
    status === 401 ||
    status === 403 ||
    (isSuccess(normal) && status >= 300 && status < 500)
  );
}

/** For the login checks. An endpoint that is meant to be open passes them. */
const ifProtected =
  (check: EndpointRule['check']): EndpointRule['check'] =>
  (exchange) =>
    exchange.requiresAuth ? check(exchange) : 'NOT_THERE';

function findData(
  kind: keyof PrivateData,
  answers: (Answer | undefined)[],
): { evidence: string } | null {
  const match = answers
    .map((answer) => answer?.privateData?.[kind])
    .find(Boolean);
  return match
    ? { evidence: `${match.count} found, for example ${match.example}` }
    : null;
}

/**
 * Looks in every answer. It's only gone if we could read all of them, and the
 * endpoint worked. For error details, a 500 without them is good enough.
 */
const findAnywhere =
  (kind: keyof PrivateData, goodError?: 500): EndpointRule['check'] =>
  ({ requiresAuth, normal, withoutKey, withWrongKey }) => {
    const answers = requiresAuth
      ? [normal, withoutKey, withWrongKey]
      : [normal];
    const canRead = (answer?: Answer) =>
      answer?.privateData !== undefined &&
      answer.statusCode !== undefined &&
      answer.statusCode !== 429 &&
      (answer.statusCode < 500 || answer.statusCode === goodError);
    const works = isSuccess(normal) || normal.statusCode === goodError;

    return (
      findData(kind, answers) ??
      (works && answers.every(canRead) ? 'NOT_THERE' : 'NOT_CHECKED')
    );
  };

const findPublicPersonalData = ({ normal, withoutKey }: Exchange): Outcome => {
  if (isRefused(withoutKey, normal)) {
    return 'NOT_THERE';
  }
  if (!isSuccess(withoutKey) || !withoutKey?.privateData) {
    return 'NOT_CHECKED';
  }
  return findData('personal', [withoutKey]) ?? 'NOT_THERE';
};

/** To add a check, add it to this list. Never reuse or rename an id. */
export const RULES: EndpointRule[] = [
  {
    id: 'AUTH_NOT_ENFORCED',
    severity: 'CRITICAL',
    title: 'Answers without a login',
    advice:
      'Check the key or token before returning any data. If this endpoint is meant to be public, correct the OpenAPI file.',
    owasp: BROKEN_LOGIN,
    check: ifProtected(({ normal, withoutKey }) => {
      if (isSuccess(withoutKey)) {
        return { evidence: `Returned ${withoutKey?.statusCode} without a key` };
      }
      return isRefused(withoutKey, normal) ? 'NOT_THERE' : 'NOT_CHECKED';
    }),
  },
  {
    id: 'ANY_KEY_ACCEPTED',
    severity: 'CRITICAL',
    title: 'Accepts a made-up key',
    advice:
      'Check that the key or token is a real one, not only that there is one.',
    owasp: BROKEN_LOGIN,
    check: ifProtected(({ normal, withoutKey, withWrongKey }) => {
      if (isSuccess(withoutKey)) {
        return 'NOT_CHECKED'; // it never looks at the key
      }
      if (isSuccess(withWrongKey)) {
        return {
          evidence: `Returned ${withWrongKey?.statusCode} with a made-up key`,
        };
      }
      return isRefused(withWrongKey, normal) ? 'NOT_THERE' : 'NOT_CHECKED';
    }),
  },
  {
    id: 'AUTH_CRASH',
    severity: 'MEDIUM',
    title: 'Crashes instead of refusing',
    advice: 'Answer 401 when the key or token is missing or wrong.',
    owasp: BROKEN_LOGIN,
    check: ifProtected(({ normal, withoutKey, withWrongKey }) => {
      // An endpoint that always crashes doesn't have a login problem.
      if (normal.statusCode === undefined || normal.statusCode >= 500) {
        return 'NOT_CHECKED';
      }
      if (withoutKey?.statusCode === 500) {
        return { evidence: 'Returned 500 without a key' };
      }
      if (withWrongKey?.statusCode === 500) {
        return { evidence: 'Returned 500 with a made-up key' };
      }
      const isFine = (answer?: Answer) =>
        isSuccess(answer) || isRefused(answer, normal);
      return isFine(withoutKey) && isFine(withWrongKey)
        ? 'NOT_THERE'
        : 'NOT_CHECKED';
    }),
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
    check: findAnywhere('stackTrace', 500),
  },
  {
    id: 'DATABASE_ERROR_EXPOSED',
    severity: 'MEDIUM',
    title: 'Database error in the response',
    advice:
      'Return a short error message and keep the details in your own logs. Check that the query uses parameters, because these errors often come with SQL injection.',
    owasp: MISCONFIGURED,
    check: findAnywhere('databaseError', 500),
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
    check: (exchange) => {
      const { normal } = exchange;
      const isPublic = typeof findPublicPersonalData(exchange) === 'object';
      // If anyone can read it, PERSONAL_DATA_PUBLIC reports it.
      if (isPublic || !isSuccess(normal) || !normal.privateData) {
        return 'NOT_CHECKED';
      }
      return findData('personal', [normal]) ?? 'NOT_THERE';
    },
  },
];

export interface RuleResults {
  found: { rule: string; evidence: string }[];
  /** The rules that are sure there is no problem. */
  notThere: string[];
}

export function runAll<T>(rules: Rule<T>[], input: T): RuleResults {
  const results: RuleResults = { found: [], notThere: [] };
  for (const rule of rules) {
    const outcome = rule.check(input);
    if (typeof outcome === 'object') {
      results.found.push({ rule: rule.id, evidence: outcome.evidence });
    } else if (outcome === 'NOT_THERE') {
      results.notThere.push(rule.id);
    }
  }
  return results;
}

/** Runs every rule on one endpoint's answers. */
export function runRules(exchange: Exchange): RuleResults {
  if (exchange.normal.statusCode === undefined) {
    return { found: [], notThere: [] }; // no answer, so we know nothing
  }
  return runAll(RULES, exchange);
}
