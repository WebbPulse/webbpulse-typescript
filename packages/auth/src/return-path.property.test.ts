import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { resolveReturnPath } from './react-router.js';
import { safeReturnPath } from './return-path.js';

const ORIGIN = 'https://app.example';

const HOME = '/home';

const SIGN_IN = '/login';

const HOSTILE_FRAGMENTS = [
  '/',
  '//',
  '\\',
  '%2F',
  '%2f',
  '%5C',
  '%252F',
  '%25',
  '%',
  '\t',
  '\n',
  '\u0000',
  '\u007f',
  ' ',
  ':',
  '@',
  '?',
  '#',
  '.',
  '..',
  'evil.example',
  'javascript:',
  'https:',
  'login',
  'a',
] as const;

const hostileCandidate: fc.Arbitrary<string> = fc.oneof(
  fc
    .array(fc.constantFrom(...HOSTILE_FRAGMENTS), { maxLength: 8 })
    .map((parts) => parts.join('')),
  fc.string({ unit: 'binary' }),
  fc.webUrl({ withQueryParameters: true, withFragments: true })
);

const segment: fc.Arbitrary<string> = fc.stringMatching(
  /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,11}$/
);

const localPath: fc.Arbitrary<string> = fc
  .array(segment, { maxLength: 5 })
  .map((segments) => `/${segments.join('/')}`);

/**
 * Every spelling of `value` a browser or router could act on: the raw value
 * and each percent-decoded layer until decoding settles or fails.
 *
 * @param value - The path under test.
 * @returns The raw value and its decoded layers.
 */
function decodedLayers(value: string): string[] {
  const layers = [value];
  let current = value;
  for (let pass = 0; pass < 5; pass += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return layers;
    }
    if (decoded === current) {
      return layers;
    }
    layers.push(decoded);
    current = decoded;
  }
  return layers;
}

/**
 * Whether `value`, and every decoded layer of it, resolves on {@link ORIGIN}.
 *
 * @param value - The path under test.
 * @returns True when no spelling leaves the origin.
 */
function staysOnOrigin(value: string): boolean {
  return decodedLayers(value).every((layer) => {
    try {
      return new URL(layer, ORIGIN).origin === ORIGIN;
    } catch {
      return false;
    }
  });
}

describe('safeReturnPath @property', () => {
  it('never returns a path that leaves the origin in any decoded layer', () => {
    fc.assert(
      fc.property(hostileCandidate, (candidate) => {
        const result = safeReturnPath(candidate, HOME);
        expect([candidate, HOME]).toContain(result);
        expect(staysOnOrigin(result)).toBe(true);
      })
    );
  });

  it('keeps every root relative path of unreserved segments', () => {
    fc.assert(
      fc.property(localPath, (path) => {
        expect(safeReturnPath(path, HOME)).toBe(path);
      })
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(hostileCandidate, (candidate) => {
        const once = safeReturnPath(candidate, HOME);
        expect(safeReturnPath(once, HOME)).toBe(once);
      })
    );
  });

  it('never returns an excluded pathname', () => {
    fc.assert(
      fc.property(localPath, fc.string(), (path, query) => {
        const candidate = `${path}?q=${encodeURIComponent(query)}`;
        const excluded = new URL(candidate, ORIGIN).pathname;
        expect(
          safeReturnPath(candidate, HOME, { excludePaths: [excluded] })
        ).toBe(HOME);
      })
    );
  });
});

describe('resolveReturnPath @property', () => {
  it('lands on the origin and never on the sign-in page', () => {
    fc.assert(
      fc.property(
        fc.option(hostileCandidate, { nil: null }),
        hostileCandidate,
        (returnTo, fromPathname) => {
          const result = resolveReturnPath(
            returnTo,
            { from: { pathname: fromPathname } },
            HOME,
            SIGN_IN
          );
          expect(staysOnOrigin(result)).toBe(true);
          if (result !== HOME) {
            expect(new URL(result, ORIGIN).pathname).not.toBe(SIGN_IN);
          }
        }
      )
    );
  });
});
