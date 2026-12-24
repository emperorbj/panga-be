import { findPrivateData } from './private-data.js';

// Built from parts, so that tools which look for leaked keys ignore them.
const AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
const GITHUB_KEY = ['ghp', 'a1B2'.repeat(9)].join('_');
const STRIPE_KEY = ['sk', 'live', 'a1B2'.repeat(6)].join('_');
const JWT = [
  'eyJhbGciOiJIUzI1NiJ9',
  'eyJzdWIiOiIxMjM0In0',
  'c2lnbmF0dXJl',
].join('.');
const BCRYPT = `$2b$10$${'a'.repeat(53)}`;

const find = (body: unknown) => findPrivateData(JSON.stringify(body));

describe('findPrivateData', () => {
  it.each([
    ['secret', { key: AWS_KEY }, 'AKIA*** in key'],
    ['secret', { key: GITHUB_KEY }, 'ghp_*** in key'],
    ['secret', { key: STRIPE_KEY }, 'sk_l*** in key'],
    ['secret', { pem: '-----BEGIN RSA PRIVATE KEY-----\nMII' }, '*** in pem'],
    ['password', { password: 'hunter2' }, '*** in password'],
    ['password', { user: { passwordHash: 'x1' } }, '*** in user.passwordHash'],
    ['password', { hashed_password: 'x1' }, '*** in hashed_password'],
    ['password', { data: BCRYPT }, '*** in data'],
    ['token', { session: JWT }, 'eyJh*** in session'],
    [
      'stackTrace',
      { error: 'Error: x\n    at run (/app/main.js:10:5)' },
      '*** in error',
    ],
    [
      'stackTrace',
      { error: 'Exception\n\tat com.shop.Main.run(Main.java:42)' },
      '*** in error',
    ],
    ...[
      'syntax error at or near "FROM"',
      'relation "users" does not exist',
      'duplicate key value violates unique constraint "users_email_key"',
      'You have an error in your SQL syntax; check the manual',
      'SQLITE_ERROR: no such table: users',
      "Unclosed quotation mark after the character string ''",
      'ORA-00933: SQL command not properly ended',
      'Invalid `prisma.user.findMany()` invocation',
    ].map(
      (message) =>
        ['databaseError', { message }, 'a database error in message'] as const,
    ),
    ['personal', { email: 'ada@shop.com' }, 'a***@shop.com in email'],
    ['personal', { phone: '+234 801 234 5678' }, '***78 in phone'],
    ['personal', { mobileNumber: 8012345678 }, '***78 in mobileNumber'],
  ] as const)('finds a %s in %j', (kind, body, example) => {
    expect(find(body)).toEqual({ [kind]: { count: 1, example } });
  });

  it('counts every match, and shows where the first one is', () => {
    const users = [{ email: 'ada@shop.com' }, { email: 'bob@shop.com' }];

    expect(find({ users })).toEqual({
      personal: { count: 2, example: 'a***@shop.com in users[].email' },
    });
  });

  it('reads web pages and plain text too', () => {
    const page = '<p>ada@shop.com</p>\nTraceback (most recent call last):';

    expect(findPrivateData(page)).toEqual({
      personal: { count: 1, example: 'a***@shop.com' },
      stackTrace: { count: 1, example: '***' },
    });
  });

  it('never shows a field name that may be data itself', () => {
    const found = find({ 'ada@shop.com': { password: 'x' }, [AWS_KEY]: 1 });

    expect(found).toEqual({
      personal: { count: 1, example: 'a***@shop.com' },
      password: { count: 1, example: '*** in *.password' },
      secret: { count: 1, example: 'AKIA***' },
    });
  });

  it.each([
    { password: null, pwd: true, passwd: '' },
    { password: '********' },
    { passwordResetAt: '2026-12-24' },
    { phone: 'none', order: '08012345678' },
    { file: `https://x.example/a?X-Amz-Credential=${AWS_KEY}%2F20261224` },
    { image: 'logo@2x', text: 'meet at 10:30:15', id: 'eyJ.eyJ.x' },
  ])('ignores %j', (body) => {
    expect(find(body)).toEqual({});
  });

  it('stays fast on responses made to slow it down', () => {
    const size = 1024 * 1024; // the most safeGet returns
    const fill = (text: string) =>
      text.repeat(Math.ceil(size / text.length)).slice(0, size);
    const bodies = [
      ...['a', '-eyJ', 'a.', 'a@a.', '\n  at ', '-----BEGIN ', 'eyJa.'].map(
        fill,
      ),
      '['.repeat(size / 2) + ']'.repeat(size / 2),
      `[${fill('"a@b.co",').slice(0, -10)}"x"]`,
    ];

    for (const body of bodies) {
      const startedAt = performance.now();
      findPrivateData(body);
      expect(performance.now() - startedAt).toBeLessThan(10_000);
    }
  }, 60_000);
});
