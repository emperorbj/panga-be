import type { PlainHttpAnswer } from '../common/safe-get.js';
import {
  API_RULES,
  OTHER_WEBSITE,
  runApiRules,
  type ApiAnswers,
} from './api-rules.js';
import { RULES } from './rules.js';

const GOOD_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-ratelimit-limit': '100',
  server: 'cloudflare',
};

const answers = (changes: Partial<ApiAnswers> = {}): ApiAnswers => ({
  headers: GOOD_HEADERS,
  fromOtherWebsite: { statusCode: 200, headers: {} },
  plainHttp: null,
  ...changes,
});

const withHeaders = (headers: ApiAnswers['headers']) =>
  runApiRules(answers({ headers: { ...GOOD_HEADERS, ...headers } })).found;

describe('rules for the whole API', () => {
  it('has no id that another rule uses', () => {
    const ids = [...RULES, ...API_RULES].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('finds nothing wrong with a good API', () => {
    const { found, notThere } = runApiRules(answers());

    expect(found).toEqual([]);
    expect(notThere).toHaveLength(API_RULES.length);
  });

  it('finds everything that is missing', () => {
    expect(runApiRules(answers({ headers: {} })).found).toEqual([
      { rule: 'NO_HSTS', evidence: 'No Strict-Transport-Security header' },
      { rule: 'NO_NOSNIFF', evidence: 'No X-Content-Type-Options header' },
      { rule: 'NO_RATE_LIMIT_HEADERS', evidence: 'No RateLimit headers' },
    ]);
  });

  it('knows that max-age=0 turns the protection off', () => {
    expect(
      withHeaders({ 'strict-transport-security': 'max-age=0' }),
    ).toMatchObject([{ rule: 'NO_HSTS' }]);
  });

  it.each([
    [{ 'x-powered-by': 'Express' }, 'X-Powered-By: Express'],
    [{ server: 'nginx/1.18.0' }, 'Server: nginx/1.18.0'],
    [{ 'x-powered-by': 'a'.repeat(500) }, `X-Powered-By: ${'a'.repeat(100)}`],
  ])('finds the software in %j', (headers, evidence) => {
    expect(withHeaders(headers)).toEqual([
      { rule: 'SOFTWARE_SHOWN', evidence },
    ]);
  });

  it.each(['ratelimit', 'ratelimit-policy', 'x-ratelimit-limit-account'])(
    'accepts the rate limit header %s',
    (name) => {
      const { 'x-ratelimit-limit': _removed, ...headers } = GOOD_HEADERS;
      expect(
        runApiRules(answers({ headers: { ...headers, [name]: '5' } })).found,
      ).toEqual([]);
    },
  );

  const outcomeOf = (id: string, changes: Partial<ApiAnswers>) => {
    const { found, notThere } = runApiRules(answers(changes));
    if (found.some(({ rule }) => rule === id)) {
      return 'FOUND';
    }
    return notThere.includes(id) ? 'NOT_THERE' : 'NOT_CHECKED';
  };

  it.each<[string, ApiAnswers['fromOtherWebsite'], string]>([
    [
      'our website, with credentials',
      {
        statusCode: 401,
        headers: {
          'access-control-allow-origin': OTHER_WEBSITE,
          'access-control-allow-credentials': 'true',
        },
      },
      'FOUND',
    ],
    [
      'our website, without credentials',
      {
        statusCode: 200,
        headers: { 'access-control-allow-origin': OTHER_WEBSITE },
      },
      'NOT_THERE',
    ],
    [
      // Browsers refuse this pair.
      'every website, with credentials',
      {
        statusCode: 200,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-credentials': 'true',
        },
      },
      'NOT_THERE',
    ],
    ['nobody', { statusCode: 500, headers: {} }, 'NOT_THERE'],
    ['too many requests', { statusCode: 429, headers: {} }, 'NOT_CHECKED'],
    ['an overloaded server', { statusCode: 503, headers: {} }, 'NOT_CHECKED'],
    ['a timeout', { problem: 'TIMEOUT' }, 'NOT_CHECKED'],
  ])('checks who may read: %s', (_label, fromOtherWebsite, expected) => {
    expect(outcomeOf('CORS_ANY_WEBSITE', { fromOtherWebsite })).toBe(expected);
  });

  it.each<[string, PlainHttpAnswer | null | undefined, string]>([
    ['data', { status: 200 }, 'FOUND'],
    ['a login error', { status: 401 }, 'FOUND'],
    [
      'a redirect to https',
      { status: 301, location: 'https://a.example' },
      'NOT_THERE',
    ],
    ['a refusal', { status: 403 }, 'NOT_THERE'],
    ['a closed port', null, 'NOT_THERE'],
    [
      'a redirect to http',
      { status: 302, location: 'http://a.example' },
      'NOT_CHECKED',
    ],
    ['a redirect to nowhere', { status: 302 }, 'NOT_CHECKED'],
    ['an overloaded server', { status: 503 }, 'NOT_CHECKED'],
    ['nothing, because we did not ask', undefined, 'NOT_CHECKED'],
  ])('checks plain http: %s', (_label, plainHttp, expected) => {
    expect(outcomeOf('PLAIN_HTTP', { plainHttp })).toBe(expected);
  });
});
