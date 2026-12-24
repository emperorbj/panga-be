import { BadRequestException } from '@nestjs/common';
import { load } from 'js-yaml';

const METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const;
const MAX_ENDPOINTS = 1000;
const MAX_PATH_LENGTH = 500;

export interface ParsedEndpoint {
  method: Uppercase<(typeof METHODS)[number]>;
  path: string;
  requiresAuth: boolean;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readFile(text: string): unknown {
  const trimmed = text.trim();
  try {
    return trimmed.startsWith('{') ? JSON.parse(trimmed) : load(trimmed);
  } catch {
    throw new BadRequestException('The file is not valid JSON or YAML');
  }
}

function isOpenApi(file: unknown): file is JsonObject {
  return (
    isObject(file) &&
    (/^3(\.|$)/.test(String(file.openapi)) ||
      /^2(\.0)?$/.test(String(file.swagger)))
  );
}

/**
 * A security list means "any one of these". An empty one means no login, and
 * so does an empty item, which makes the login optional.
 */
const needsLogin = (security: unknown) =>
  Array.isArray(security) &&
  security.length > 0 &&
  security.every((item) => isObject(item) && Object.keys(item).length > 0);

function checkPath(path: string, item: unknown): asserts item is JsonObject {
  // One "/" at the start, and no spaces, control characters, "?", "#" or "\".
  if (!/^\/(?!\/)[^\s\p{Cc}?#\\]*$/u.test(path)) {
    throw new BadRequestException(`Invalid path: ${path.slice(0, 100)}`);
  }
  if (path.length > MAX_PATH_LENGTH) {
    throw new BadRequestException(
      `A path is longer than ${MAX_PATH_LENGTH} characters`,
    );
  }
  if (!isObject(item)) {
    throw new BadRequestException(`Nothing is defined for the path ${path}`);
  }
  // Following links could make us read an address an attacker chose.
  if ('$ref' in item) {
    throw new BadRequestException(
      `The path ${path} uses $ref, which is not supported. Combine everything into one file first`,
    );
  }
}

/** Reads the endpoints from the text of an OpenAPI 3 or Swagger 2 file. */
export function parseOpenApi(text: string): ParsedEndpoint[] {
  const file = readFile(text);
  if (!isOpenApi(file)) {
    throw new BadRequestException('This is not an OpenAPI 3 or Swagger 2 file');
  }

  const endpoints: ParsedEndpoint[] = [];
  for (const [path, item] of Object.entries(file.paths ?? {})) {
    if (path.startsWith('x-')) {
      continue; // extra information, not a path
    }
    checkPath(path, item);

    for (const method of METHODS) {
      if (!(method in item)) {
        continue;
      }
      const operation = item[method];
      // An endpoint's own rule replaces the rule for the whole file.
      const security =
        isObject(operation) && 'security' in operation
          ? operation.security
          : file.security;

      endpoints.push({
        method: method.toUpperCase() as ParsedEndpoint['method'],
        path,
        requiresAuth: needsLogin(security),
      });
    }
    if (endpoints.length > MAX_ENDPOINTS) {
      throw new BadRequestException(
        `The file has more than ${MAX_ENDPOINTS} endpoints`,
      );
    }
  }

  if (endpoints.length === 0) {
    throw new BadRequestException('The file has no endpoints');
  }
  return endpoints;
}
