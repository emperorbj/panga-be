import { BadRequestException } from '@nestjs/common';

const PLACEHOLDER = /\{([^{}]+)\}/g;
// No control characters or broken text, and not "." or "..", which would
// change the path itself.
const VALUE = /^(?!\.{1,2}$)[^\p{C}]{1,100}$/u;

/** Throws a 400 unless there is one usable value for each name in the path. */
export function checkPathValues(
  path: string,
  values: Record<string, unknown>,
): asserts values is Record<string, string> {
  const names = [
    ...new Set([...path.matchAll(PLACEHOLDER)].map(([, name]) => name)),
  ];
  if (names.length === 0) {
    throw new BadRequestException('This path does not need any values');
  }
  const given = Object.keys(values);
  if (
    given.length !== names.length ||
    !names.every((name) => given.includes(name))
  ) {
    throw new BadRequestException(
      `Give a value for each of: ${names.join(', ')}`,
    );
  }
  for (const name of names) {
    const value = values[name];
    if (typeof value !== 'string' || !VALUE.test(value)) {
      throw new BadRequestException(
        `The value for ${name} must be text of 1 to 100 characters`,
      );
    }
  }
}

/** Turns /orders/{id} into /orders/1. Leaves names without a value as is. */
export function fillPath(path: string, values: Record<string, string>): string {
  return path.replace(PLACEHOLDER, (placeholder, name: string) =>
    Object.hasOwn(values, name)
      ? encodeURIComponent(values[name])
      : placeholder,
  );
}
