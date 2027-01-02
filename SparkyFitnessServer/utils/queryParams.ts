import type { Request } from 'express';
import { ValidationError } from './errors.js';

/**
 * A text query parameter, or undefined when it is absent. Express parses a
 * repeated key (`?q=a&q=b`) as an array and `?q[x]=a` as an object, so anything
 * but a single value is refused with a 400.
 */
export function textQueryParam(
  query: Request['query'],
  name: string
): string | undefined {
  const value = query[name];
  if (value === undefined || typeof value === 'string') return value;
  throw new ValidationError(`${name} must be a single text value.`);
}

/** A comma-separated query parameter as a list; empty when it is absent. */
export function listQueryParam(query: Request['query'], name: string) {
  return textQueryParam(query, name)?.split(',').filter(Boolean) ?? [];
}
