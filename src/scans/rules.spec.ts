import { findPrivateData } from './private-data.js';
import { RULES, runRules, type Answer, type Exchange } from './rules.js';

const status = (statusCode: number): Answer => ({ statusCode });
const personal = { personal: { count: 2, example: 'a***@shop.com in email' } };

const protectedWith = (
  normal: Answer,
  withoutKey: Answer,
  withWrongKey?: Answer,
): Exchange => ({ requiresAuth: true, normal, withoutKey, withWrongKey });

const open = (answer: Answer): Exchange => ({
  requiresAuth: false,
  normal: answer,
  withoutKey: answer,
});

const idsOf = (exchange: Exchange) =>
  runRules(exchange).found.map(({ rule }) => rule);

describe('scan rules', () => {
  it('has a different id for every rule', () => {
    expect(new Set(RULES.map(({ id }) => id)).size).toBe(RULES.length);
  });

  it.each<[string, Exchange, string[]]>([
    [
      'a protected endpoint that refuses both',
      protectedWith(status(200), status(401), status(403)),
      [],
    ],
    ['an open endpoint', open(status(200)), []],
    [
      'no login at all',
      protectedWith(status(200), status(200), status(200)),
      ['AUTH_NOT_ENFORCED'],
    ],
    [
      'any key',
      protectedWith(status(200), status(401), status(204)),
      ['ANY_KEY_ACCEPTED'],
    ],
    [
      'a crash without a key',
      protectedWith(status(200), status(500), status(401)),
      ['AUTH_CRASH'],
    ],
    [
      'a crash with a wrong key',
      protectedWith(status(200), status(401), status(500)),
      ['AUTH_CRASH'],
    ],
    [
      'an endpoint that always crashes',
      protectedWith(status(500), status(500), status(500)),
      [],
    ],
    [
      'a redirect to a login page',
      protectedWith(status(200), status(302), status(302)),
      [],
    ],
    [
      'no answer to the extra requests',
      protectedWith(
        status(200),
        { problem: 'TIMEOUT' },
        { problem: 'TIMEOUT' },
      ),
      [],
    ],
    [
      'a response that is too large, without a key',
      protectedWith(status(200), { statusCode: 200, problem: 'TOO_LARGE' }),
      ['AUTH_NOT_ENFORCED'],
    ],
  ])('checks %s', (_label, exchange, expected) => {
    expect(idsOf(exchange)).toEqual(expected);
  });

  it('rates personal data by who can read it', () => {
    const withData = { statusCode: 200, privateData: personal };

    expect(runRules(open(withData)).found).toEqual([
      {
        rule: 'PERSONAL_DATA_PUBLIC',
        evidence: '2 found, for example a***@shop.com in email',
      },
    ]);
    expect(idsOf(protectedWith(withData, status(401)))).toEqual([
      'PERSONAL_DATA',
    ]);
    // An error page may show a support address.
    expect(
      idsOf(
        protectedWith(status(200), { statusCode: 401, privateData: personal }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['secret', 'SECRET_EXPOSED'],
    ['password', 'PASSWORD_EXPOSED'],
    ['token', 'TOKEN_EXPOSED'],
    ['stackTrace', 'STACK_TRACE_EXPOSED'],
    ['databaseError', 'DATABASE_ERROR_EXPOSED'],
  ])('finds a %s in any answer, even an error', (kind, rule) => {
    const leak = {
      statusCode: 401,
      privateData: { [kind]: { count: 1, example: '***' } },
    };

    expect(idsOf(open({ ...leak, statusCode: 500 }))).toEqual([rule]);
    expect(idsOf(protectedWith(status(200), leak))).toEqual([rule]);
    expect(idsOf(protectedWith(status(200), status(401), leak))).toEqual([
      rule,
    ]);
  });

  describe('is only sure that a problem is gone when it could check', () => {
    const LOGIN = ['AUTH_NOT_ENFORCED', 'ANY_KEY_ACCEPTED', 'AUTH_CRASH'];
    const DETAILS = ['STACK_TRACE_EXPOSED', 'DATABASE_ERROR_EXPOSED'];
    const PUBLIC = 'PERSONAL_DATA_PUBLIC';
    const ALL = RULES.map(({ id }) => id);
    const without = (...ids: string[]) => ALL.filter((id) => !ids.includes(id));
    /** An answer we could read, with nothing private in it. */
    const read = (statusCode: number): Answer => ({
      statusCode,
      privateData: {},
    });
    const tooLarge: Answer = { statusCode: 200, problem: 'TOO_LARGE' };
    const timeout: Answer = { problem: 'TIMEOUT' };

    it.each<[string, Exchange, string[]]>([
      ['all is well', protectedWith(read(200), read(401), read(403)), ALL],
      ['an open endpoint works', open(read(200)), ALL],
      ['nothing answered', { requiresAuth: true, normal: timeout }, []],
      ['an open endpoint timed out', open(timeout), []],
      [
        'the saved key stopped working',
        protectedWith(read(401), read(401), read(401)),
        [...LOGIN, PUBLIC],
      ],
      [
        'there is no saved key',
        protectedWith(read(401), read(401)),
        ['AUTH_NOT_ENFORCED', PUBLIC],
      ],
      [
        'the extra requests timed out',
        protectedWith(read(200), timeout, timeout),
        ['PERSONAL_DATA'],
      ],
      [
        'it was asked too often',
        protectedWith(read(200), read(429), read(429)),
        ['PERSONAL_DATA'],
      ],
      [
        'the answer is too large',
        protectedWith(tooLarge, read(401), read(401)),
        [...LOGIN, PUBLIC],
      ],
      [
        'it hides protected pages with a 404',
        protectedWith(read(200), read(404), read(404)),
        ALL,
      ],
      [
        'it no longer exists',
        protectedWith(read(404), read(404), read(404)),
        [],
      ],
      // It may only have lost its database, but it did hide the details.
      ['it fails without details', open(read(500)), [...LOGIN, ...DETAILS]],
      ['the server is overloaded', open(read(503)), LOGIN],
      [
        'it stopped checking keys',
        protectedWith(read(200), read(200), read(200)),
        without('AUTH_NOT_ENFORCED', 'ANY_KEY_ACCEPTED'),
      ],
    ])('when %s', (_label, exchange, expected) => {
      expect(runRules(exchange).notThere.sort()).toEqual([...expected].sort());
    });

    it('never says a problem is both found and gone', () => {
      const leak: Answer = {
        statusCode: 200,
        privateData: findPrivateData('{ "email": "a@b.co", "password": "x" }'),
      };
      for (const exchange of [
        open(leak),
        protectedWith(leak, read(401), read(401)),
        protectedWith(leak, leak, leak),
      ]) {
        const { found, notThere } = runRules(exchange);
        expect(found.filter(({ rule }) => notThere.includes(rule))).toEqual([]);
        expect(found.length).toBeGreaterThan(1);
      }
    });
  });
});
