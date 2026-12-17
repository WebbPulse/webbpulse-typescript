import { describe, expect, it } from 'vitest';

import { ApiResponseValidationError } from './errors.js';
import { parseResponse } from './parse.js';
import { pagedResponseParser, parsePagedResponse } from './paged-response.js';

/**
 * Parses a row that must be a string.
 *
 * @param value - The untyped row.
 * @returns The row.
 */
function parseString(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('not a string');
  }
  return value;
}

describe('parsePagedResponse', () => {
  it('accepts the full shape', () => {
    expect(
      parsePagedResponse(
        {
          items: ['a', 'b'],
          next_cursor: 'c1',
          total: 1000,
          total_is_lower_bound: true,
        },
        parseString
      )
    ).toEqual({
      items: ['a', 'b'],
      next_cursor: 'c1',
      total: 1000,
      total_is_lower_bound: true,
    });
  });

  it('reads absent total and total_is_lower_bound as null and false', () => {
    expect(
      parsePagedResponse({ items: [], next_cursor: null }, parseString)
    ).toEqual({
      items: [],
      next_cursor: null,
      total: null,
      total_is_lower_bound: false,
    });
  });

  it('accepts an explicit null total', () => {
    expect(
      parsePagedResponse(
        { items: ['a'], next_cursor: null, total: null },
        parseString
      ).total
    ).toBeNull();
  });

  it('accepts a schema object as the item parser', () => {
    const schema = { parse: parseString };
    expect(
      parsePagedResponse({ items: ['x'], next_cursor: null }, schema).items
    ).toEqual(['x']);
  });

  it.each([
    ['a non-object body', null],
    ['an array body', []],
    ['missing items', { next_cursor: null }],
    ['non-array items', { items: 'a', next_cursor: null }],
    ['missing next_cursor', { items: [] }],
    ['a numeric next_cursor', { items: [], next_cursor: 3 }],
    ['a string total', { items: [], next_cursor: null, total: '3' }],
    ['a negative total', { items: [], next_cursor: null, total: -1 }],
    ['a fractional total', { items: [], next_cursor: null, total: 1.5 }],
    [
      'a non-boolean lower bound',
      { items: [], next_cursor: null, total_is_lower_bound: 'yes' },
    ],
    [
      'a null lower bound',
      { items: [], next_cursor: null, total_is_lower_bound: null },
    ],
    ['a row the item parser rejects', { items: [1], next_cursor: null }],
  ])('rejects %s', (_name, body) => {
    expect(() => parsePagedResponse(body, parseString)).toThrow(TypeError);
  });
});

describe('pagedResponseParser', () => {
  it('turns a bad body into an ApiResponseValidationError through parseResponse', () => {
    expect(() =>
      parseResponse(pagedResponseParser(parseString), { items: 'nope' })
    ).toThrow(ApiResponseValidationError);
  });

  it('parses a good body through parseResponse', () => {
    expect(
      parseResponse(pagedResponseParser(parseString), {
        items: ['a'],
        next_cursor: null,
        total: 1,
      })
    ).toEqual({
      items: ['a'],
      next_cursor: null,
      total: 1,
      total_is_lower_bound: false,
    });
  });
});
