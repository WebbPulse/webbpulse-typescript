/**
 * The boundary schema for the WebbPulse paged list body, the TypeScript half
 * of Python's `webbpulse.listing.PagedResponse[T]`.
 */

import type { ResponseParseFunction, ResponseParser } from './parse.js';

/**
 * One page of a WebbPulse cursor paged list, as the API sends it. Matches
 * Python's `webbpulse.listing.PagedResponse[T]` field for field.
 */
export interface PagedResponse<T> {
  /** The rows on this page, in order. */
  items: readonly T[];
  /** The cursor that reads the page after this one, or null at the end. */
  next_cursor: string | null;
  /**
   * How many rows match the query, or null when the server did not count
   * them. The server counts only on page one, the request with no cursor;
   * later pages send null.
   */
  total: number | null;
  /**
   * True when the server stopped counting at a cap, so `total` is a floor
   * rather than the exact count.
   */
  total_is_lower_bound: boolean;
}

/**
 * Narrows an unknown value to a plain object.
 *
 * @param value - The value to test.
 * @returns Whether it is a non-null, non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Runs an item parser, whether it is a function or a schema object.
 *
 * @param parser - The parse function or schema for one row.
 * @param value - The untyped row.
 * @returns The parsed row.
 */
function parseItem<T>(parser: ResponseParser<T>, value: unknown): T {
  return typeof parser === 'function' ? parser(value) : parser.parse(value);
}

/**
 * Reads the optional `total` field: absent or null is null, anything else must
 * be a non-negative integer.
 *
 * @param value - The raw field.
 * @returns The total, or null.
 * @throws TypeError when the field is present and not a non-negative integer.
 */
function readTotal(value: unknown): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new TypeError(
      'Paged response: total must be a non-negative integer or null.'
    );
  }
  return value;
}

/**
 * Reads the optional `total_is_lower_bound` field: absent is false, anything
 * else must be a boolean.
 *
 * @param value - The raw field.
 * @returns The flag.
 * @throws TypeError when the field is present and not a boolean.
 */
function readLowerBound(value: unknown): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== 'boolean') {
    throw new TypeError(
      'Paged response: total_is_lower_bound must be a boolean.'
    );
  }
  return value;
}

/**
 * Validates an untyped body as a {@link PagedResponse}, parsing every row with
 * `itemParser`. `total` and `total_is_lower_bound` may be absent on the wire
 * and read as null and false.
 *
 * @param value - The untyped body.
 * @param itemParser - The parse function or schema for one row.
 * @returns The typed page.
 * @throws TypeError when the body does not fit the shape, or whatever
 *   `itemParser` throws for a row. Through `client.get`'s `parse` option
 *   either becomes an `ApiResponseValidationError`.
 */
export function parsePagedResponse<T>(
  value: unknown,
  itemParser: ResponseParser<T>
): PagedResponse<T> {
  if (!isRecord(value)) {
    throw new TypeError('Paged response: body must be an object.');
  }
  const { items, next_cursor: nextCursor } = value;
  if (!Array.isArray(items)) {
    throw new TypeError('Paged response: items must be an array.');
  }
  if (nextCursor !== null && typeof nextCursor !== 'string') {
    throw new TypeError(
      'Paged response: next_cursor must be a string or null.'
    );
  }
  return {
    items: items.map((item: unknown) => parseItem(itemParser, item)),
    next_cursor: nextCursor,
    total: readTotal(value['total']),
    total_is_lower_bound: readLowerBound(value['total_is_lower_bound']),
  };
}

/**
 * A parser for `client.get`'s `parse` option that validates a paged body and
 * every row in it.
 *
 * @param itemParser - The parse function or schema for one row.
 * @example
 * ```ts
 * const { data } = await client.get('/issues/', {
 *   query: { cursor },
 *   signal,
 *   parse: pagedResponseParser(IssueSchema),
 * });
 * ```
 * @returns A parse function for the whole page.
 */
export function pagedResponseParser<T>(
  itemParser: ResponseParser<T>
): ResponseParseFunction<PagedResponse<T>> {
  return (value) => parsePagedResponse(value, itemParser);
}
