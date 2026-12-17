import { describe, expect, it } from 'vitest';

import { formatSize, parseSize, SizeError } from './size.js';

describe('parseSize', () => {
  it.each([
    [0, 0],
    [1234, 1234],
    [12.6, 13],
    ['512', 512],
    ['512 B', 512],
    ['180 kB', 180_000],
    ['180kb', 180_000],
    ['1.5 MB', 1_500_000],
    ['2 KiB', 2048],
    ['1 MiB', 1_048_576],
    ['  10 kB  ', 10_000],
  ])('reads %j as %d bytes', (input, bytes) => {
    expect(parseSize(input)).toBe(bytes);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects the number %d',
    (input) => {
      expect(() => parseSize(input)).toThrowError(SizeError);
    }
  );

  it.each(['', 'kB', '-5 kB', '180 GB', '1,000 B', 'ten kB'])(
    'rejects the string %j',
    (input) => {
      expect(() => parseSize(input)).toThrowError(SizeError);
    }
  );

  it('names the allowed units when the unit is unknown', () => {
    expect(() => parseSize('3 GB')).toThrowError(/B, kB, KiB, MB or MiB/);
  });
});

describe('formatSize', () => {
  it('prints bytes below one kilobyte', () => {
    expect(formatSize(999)).toBe('999 B');
  });

  it('prints decimal kilobytes from one kilobyte up', () => {
    expect(formatSize(1000)).toBe('1.00 kB');
    expect(formatSize(180_250)).toBe('180.25 kB');
  });
});
