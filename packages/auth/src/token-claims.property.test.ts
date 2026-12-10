import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { decodeJwtClaims, readAuthTime } from './token-claims.js';

/**
 * Encodes text as an unpadded base64url JWT segment.
 *
 * @param text - The text to encode.
 * @returns The segment.
 */
function segmentOf(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

/**
 * Builds an unsigned JWT whose payload is `claims` serialized as JSON.
 *
 * @param claims - The payload.
 * @returns The token.
 */
function tokenOf(claims: Record<string, unknown>): string {
  return [
    segmentOf('{"alg":"none"}'),
    segmentOf(JSON.stringify(claims)),
    'signature',
  ].join('.');
}

const claims: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(
  fc.string({ unit: 'grapheme' }),
  fc.jsonValue()
);

describe('decodeJwtClaims @property', () => {
  it('round-trips any JSON object payload', () => {
    fc.assert(
      fc.property(claims, (payload) => {
        const expected: unknown = JSON.parse(JSON.stringify(payload));
        expect(decodeJwtClaims(tokenOf(payload))).toEqual(expected);
      })
    );
  });

  it('returns null or a plain object for any token', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (token) => {
        const decoded = decodeJwtClaims(token);
        if (decoded !== null) {
          expect(typeof decoded).toBe('object');
          expect(Array.isArray(decoded)).toBe(false);
        }
      })
    );
  });
});

describe('readAuthTime @property', () => {
  it('reads back any finite auth_time claim', () => {
    fc.assert(
      fc.property(
        fc.double({ noNaN: true, noDefaultInfinity: true }),
        claims,
        (authTime, rest) => {
          const token = tokenOf({ ...rest, auth_time: authTime });
          expect(readAuthTime(token)).toBe(
            Object.is(authTime, -0) ? 0 : authTime
          );
        }
      )
    );
  });
});
