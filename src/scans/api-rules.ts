import type { IncomingHttpHeaders } from 'node:http';
import type { PlainHttpAnswer } from '../common/safe-get.js';
import {
  isSuccess,
  MISCONFIGURED,
  runAll,
  type Answer,
  type Outcome,
  type Rule,
  type RuleResults,
} from './rules.js';

/** The path of a finding that is about the whole API. */
export const WHOLE_API = '*';

/** The website we pretend to be. It doesn't exist. */
export const OTHER_WEBSITE = 'https://panga-check.example';

/** What we know about the API as a whole. */
export interface ApiAnswers {
  /** The headers of an endpoint that works. */
  headers: IncomingHttpHeaders;
  /** The same endpoint, asked by a page on another website. */
  fromOtherWebsite: Answer;
  /** On plain http. Undefined if we didn't ask, null if nothing answered. */
  plainHttp?: PlainHttpAnswer | null;
}

const REDIRECT_TO_HTTPS = /^https:\/\//i;
const RATE_LIMIT_HEADER = /^(?:x-)?rate-?limit/;
const VERSION = /\/\d/;

const missing = (header: string): Outcome => ({
  evidence: `No ${header} header`,
});

/** Checks on things that are usually set once, for all endpoints. */
export const API_RULES: Rule<ApiAnswers>[] = [
  {
    id: 'CORS_ANY_WEBSITE',
    severity: 'HIGH',
    title: "Any website can read a logged-in user's data",
    advice:
      'Allow only the websites you know, instead of copying the Origin header into Access-Control-Allow-Origin.',
    owasp: MISCONFIGURED,
    check: ({ fromOtherWebsite: { statusCode = 0, headers } }) => {
      if (!headers || statusCode === 429 || statusCode > 500) {
        return 'NOT_CHECKED';
      }
      return headers['access-control-allow-origin'] === OTHER_WEBSITE &&
        headers['access-control-allow-credentials'] === 'true'
        ? { evidence: `Allowed ${OTHER_WEBSITE}, with credentials` }
        : 'NOT_THERE';
    },
  },
  {
    id: 'PLAIN_HTTP',
    severity: 'MEDIUM',
    title: 'Also answers without encryption',
    advice:
      'Redirect http to https, or close port 80. Otherwise keys and data can be read on the way.',
    owasp: MISCONFIGURED,
    check: ({ plainHttp }) => {
      if (plainHttp === undefined) {
        return 'NOT_CHECKED';
      }
      if (plainHttp === null) {
        return 'NOT_THERE'; // it answered on https just now, so http is closed
      }
      const { status, location = '' } = plainHttp;
      // A 401 means that it looked for a key.
      if (isSuccess({ statusCode: status }) || status === 401) {
        return { evidence: `Returned ${status} on http` };
      }
      const isRedirect = status >= 300 && status < 400;
      if (status === 429 || status >= 500) {
        return 'NOT_CHECKED';
      }
      return isRedirect && !REDIRECT_TO_HTTPS.test(location)
        ? 'NOT_CHECKED'
        : 'NOT_THERE';
    },
  },
  {
    id: 'NO_HSTS',
    severity: 'LOW',
    title: 'Browsers may use it without encryption',
    advice:
      'Send "Strict-Transport-Security: max-age=31536000", so browsers always use https.',
    owasp: MISCONFIGURED,
    check: ({ headers }) =>
      /max-age="?[1-9]/i.test(headers['strict-transport-security'] ?? '')
        ? 'NOT_THERE'
        : missing('Strict-Transport-Security'),
  },
  {
    id: 'NO_NOSNIFF',
    severity: 'LOW',
    title: 'Browsers may guess the type of a response',
    advice:
      'Send "X-Content-Type-Options: nosniff", so browsers never treat data as a web page.',
    owasp: MISCONFIGURED,
    check: ({ headers }) =>
      String(headers['x-content-type-options']).toLowerCase() === 'nosniff'
        ? 'NOT_THERE'
        : missing('X-Content-Type-Options'),
  },
  {
    id: 'SOFTWARE_SHOWN',
    severity: 'LOW',
    title: 'Shows which software it runs',
    advice:
      'Remove this header, or at least the version. It tells attackers which known weaknesses to try.',
    owasp: MISCONFIGURED,
    check: ({ headers }) => {
      const poweredBy = headers['x-powered-by'];
      if (poweredBy) {
        return {
          evidence: `X-Powered-By: ${String(poweredBy).slice(0, 100)}`,
        };
      }
      const server = String(headers.server ?? '');
      return VERSION.test(server)
        ? { evidence: `Server: ${server.slice(0, 100)}` }
        : 'NOT_THERE';
    },
  },
  {
    id: 'NO_RATE_LIMIT_HEADERS',
    severity: 'INFO',
    title: 'No sign of a rate limit',
    advice:
      'Check that you limit how many requests one client can send. If you do, consider sending RateLimit headers.',
    owasp: 'API4:2023 Unrestricted Resource Consumption',
    check: ({ headers }) =>
      Object.keys(headers).some((name) => RATE_LIMIT_HEADER.test(name))
        ? 'NOT_THERE'
        : { evidence: 'No RateLimit headers' },
  },
];

/** Runs every rule about the API as a whole. */
export const runApiRules = (answers: ApiAnswers): RuleResults =>
  runAll(API_RULES, answers);
