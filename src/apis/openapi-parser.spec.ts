import { parseOpenApi } from './openapi-parser.js';

const openApi = (paths: object, extra: object = {}) =>
  JSON.stringify({ openapi: '3.1.0', paths, ...extra });

const login = [{ bearer: [] }];

describe('parseOpenApi', () => {
  it('reads a YAML file', () => {
    const file = `
openapi: 3.0.3
info: { title: Shop, version: '1' }
security:
  - bearer: []
paths:
  /products:
    get:
      security: []
  /orders/{id}:
    parameters: []
    get:
      summary: One order
    delete:
`;
    expect(parseOpenApi(file)).toEqual([
      { method: 'GET', path: '/products', requiresAuth: false },
      { method: 'GET', path: '/orders/{id}', requiresAuth: true },
      { method: 'DELETE', path: '/orders/{id}', requiresAuth: true },
    ]);
  });

  it.each(['swagger: 2.0', 'swagger: "2.0"', 'openapi: 3.0', 'openapi: 3.2.0'])(
    'accepts "%s"',
    (version) =>
      expect(parseOpenApi(`${version}\npaths: { /a: { get: {} } }`)).toEqual([
        { method: 'GET', path: '/a', requiresAuth: false },
      ]),
  );

  it('accepts JSON with a byte order mark, as Windows tools write it', () => {
    expect(
      parseOpenApi(`\uFEFF${openApi({ '/a': { get: {} } })}`),
    ).toHaveLength(1);
  });

  it.each([
    ['no rule anywhere', undefined, {}, false],
    ['a rule for the whole file', login, {}, true],
    ['its own rule', undefined, { security: login }, true],
    ['its own rule that opens it', login, { security: [] }, false],
    [
      'a choice of two logins',
      undefined,
      { security: [...login, { key: [] }] },
      true,
    ],
    ['an optional login', undefined, { security: [...login, {}] }, false],
    ['a broken rule', undefined, { security: [null] }, false],
  ])('works out the login for %s', (_label, security, operation, expected) => {
    const file = openApi({ '/a': { get: operation } }, { security });

    expect(parseOpenApi(file)[0].requiresAuth).toBe(expected);
  });

  it('ignores extra information', () => {
    const file = openApi({
      'x-internal': { get: {} },
      '/a': { get: {}, 'x-note': 'hi', summary: 'A', servers: [] },
    });

    expect(parseOpenApi(file)).toHaveLength(1);
  });

  it.each([
    ['', 'The file is not valid JSON or YAML'],
    ['hello', 'This is not an OpenAPI 3 or Swagger 2 file'],
    ['[]', 'This is not an OpenAPI 3 or Swagger 2 file'],
    ['{"openapi": "4.0.0"}', 'This is not an OpenAPI 3 or Swagger 2 file'],
    ['{"openapi": ', 'The file is not valid JSON or YAML'],
    ['a: b: c', 'The file is not valid JSON or YAML'],
    [`a: ${'['.repeat(100_000)}`, 'The file is not valid JSON or YAML'],
    [openApi({}), 'The file has no endpoints'],
    ['{"openapi": "3.1.0"}', 'The file has no endpoints'],
    [openApi({ '/a': null }), 'Nothing is defined for the path /a'],
    [
      openApi({ '/a': { $ref: 'https://169.254.169.254/' } }),
      'The path /a uses $ref, which is not supported. Combine everything into one file first',
    ],
  ])('rejects the file %.40s', (file, message) => {
    expect(() => parseOpenApi(file)).toThrow(message);
  });

  it.each([
    'orders',
    '//evil.com/a',
    '/a?b=1',
    '/a#b',
    '/a b',
    '/a\u0000',
    '\\a',
  ])('rejects the path %j', (path) =>
    expect(() => parseOpenApi(openApi({ [path]: { get: {} } }))).toThrow(
      'Invalid path',
    ),
  );

  it('rejects very long paths and too many endpoints', () => {
    const long = { [`/${'a'.repeat(500)}`]: { get: {} } };
    const paths = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`/${i}`, { get: {} }]),
      );

    expect(() => parseOpenApi(openApi(long))).toThrow('longer than 500');
    expect(parseOpenApi(openApi(paths(1000)))).toHaveLength(1000);
    expect(() => parseOpenApi(openApi(paths(1001)))).toThrow('more than 1000');
  });
});
