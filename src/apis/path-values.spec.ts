import { checkPathValues, fillPath } from './path-values.js';

describe('path values', () => {
  it('fills in every name, and keeps each value in its place', () => {
    expect(fillPath('/users/{id}/orders/{order-id}', { id: '1' })).toBe(
      '/users/1/orders/{order-id}',
    );
    expect(fillPath('/{a}/{a}.json', { a: '../x?y=1#z' })).toBe(
      '/..%2Fx%3Fy%3D1%23z/..%2Fx%3Fy%3D1%23z.json',
    );
  });

  it('accepts one value for each name', () => {
    expect(() =>
      checkPathValues('/{a}/{b}/{a}', { b: '1', a: 'é ü' }),
    ).not.toThrow();
  });

  it.each([
    ['/orders', { id: '1' }, 'does not need any values'],
    ['/orders/{id}', {}, 'Give a value for each of: id'],
    ['/orders/{id}', { other: '1' }, 'Give a value for each of: id'],
    ['/{a}/{b}', { a: '1' }, 'Give a value for each of: a, b'],
    ['/orders/{id}', { id: '1', other: '2' }, 'Give a value for each of: id'],
    ['/orders/{id}', { id: 1 }, 'must be text'],
    ['/orders/{id}', { id: '' }, 'must be text'],
    ['/orders/{id}', { id: '..' }, 'must be text'],
    ['/orders/{id}', { id: 'a\nb' }, 'must be text'],
    ['/orders/{id}', { id: '\ud800' }, 'must be text'],
    ['/orders/{id}', { id: 'a'.repeat(101) }, 'must be text'],
  ])('rejects %s with %j', (path, values, message) => {
    expect(() => checkPathValues(path, values)).toThrow(message);
  });
});
