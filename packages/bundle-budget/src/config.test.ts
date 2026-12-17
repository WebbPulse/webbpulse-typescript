import { describe, expect, it } from 'vitest';

import { BudgetConfigError, isRecord, parseConfig } from './config.js';

/**
 * Captures the error parseConfig throws for an input.
 *
 * @param input - The raw configuration.
 * @returns The thrown configuration error.
 */
function issuesOf(input: unknown): string[] {
  try {
    parseConfig(input);
  } catch (error) {
    if (error instanceof BudgetConfigError) {
      return error.issues;
    }
    throw error;
  }
  throw new Error('parseConfig did not throw');
}

describe('parseConfig', () => {
  it('reads sizes as strings or bytes and keeps route order', () => {
    expect(
      parseConfig({
        $schema: './schema.json',
        initial: '180 kB',
        perChunk: 120_000,
        total: '1 MB',
        routes: { 'assets/settings-*.js': '40 kB', '**/admin-*.js': 50_000 },
      })
    ).toEqual({
      initial: 180_000,
      perChunk: 120_000,
      total: 1_000_000,
      routes: [
        { glob: 'assets/settings-*.js', max: 40_000 },
        { glob: '**/admin-*.js', max: 50_000 },
      ],
    });
  });

  it('defaults routes to none', () => {
    expect(parseConfig({ initial: 1, perChunk: 2, total: 3 }).routes).toEqual(
      []
    );
  });

  it.each([null, [], 'budget', 42])('rejects the non-object %j', (input) => {
    expect(issuesOf(input)).toEqual([
      'the configuration must be a JSON object',
    ]);
  });

  it('reports every missing required budget at once', () => {
    expect(issuesOf({})).toEqual([
      'initial is required',
      'perChunk is required',
      'total is required',
    ]);
  });

  it('rejects unknown keys so a misspelt budget fails loudly', () => {
    expect(
      issuesOf({ initial: 1, perchunk: 2, perChunk: 2, total: 3 })
    ).toEqual(['unknown key "perchunk"']);
  });

  it('reports sizes of the wrong type and unparseable sizes', () => {
    const issues = issuesOf({ initial: true, perChunk: '12 GB', total: -1 });
    expect(issues).toHaveLength(3);
    expect(issues[0]).toMatch(/^initial must be a size string/);
    expect(issues[1]).toMatch(/^perChunk: size "12 GB" has unknown unit/);
    expect(issues[2]).toMatch(/^total: size must be a non-negative/);
  });

  it('rejects routes that are not an object', () => {
    expect(
      issuesOf({ initial: 1, perChunk: 2, total: 3, routes: ['a'] })
    ).toEqual(['routes must be an object mapping a glob to a size']);
  });

  it('rejects blank route globs and bad route sizes', () => {
    expect(
      issuesOf({
        initial: 1,
        perChunk: 2,
        total: 3,
        routes: { ' ': 1, 'assets/*.js': 'big' },
      })
    ).toEqual([
      'routes keys must be non-empty globs',
      'routes["assets/*.js"]: size "big" is not a number with a unit',
    ]);
  });

  it('formats every issue into the error message', () => {
    expect(() => parseConfig({})).toThrowError(
      /Invalid bundle budget configuration:\n {2}- initial is required/
    );
  });
});

describe('isRecord', () => {
  it('accepts plain objects only', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('x')).toBe(false);
  });
});
