import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Plugin } from 'vitest/config';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COVERAGE_EXCLUDE,
  SHARED_SETUP_FILE,
  defineAppTestConfig,
} from './index';

/** A stand-in for the app's React plugin. */
const reactPlugin: Plugin = { name: 'react-stand-in' };

/**
 * Narrows a parsed JSON value to an object keyed by strings.
 *
 * @param value - The value to check.
 * @returns Whether the value is a non-null, non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads one subpath's entry from the package's exports map.
 *
 * @param subpath - The subpath, such as `./setup`.
 * @returns The entry's conditions, or undefined when the subpath is not
 *   exported.
 */
function readExport(subpath: string): Record<string, unknown> | undefined {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  );
  if (!isRecord(manifest) || !isRecord(manifest['exports'])) {
    return undefined;
  }
  const entry = manifest['exports'][subpath];
  return isRecord(entry) ? entry : undefined;
}

describe('defineAppTestConfig', () => {
  it('defaults to jsdom, globals, the shared setup and v8 coverage', () => {
    const config = defineAppTestConfig();
    expect(config.plugins).toEqual([]);
    expect(config.test).toMatchObject({
      globals: true,
      environment: 'jsdom',
      setupFiles: [SHARED_SETUP_FILE],
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['node_modules/**', 'dist/**'],
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json', 'html'],
        include: ['src/**/*.{ts,tsx}'],
        exclude: [...DEFAULT_COVERAGE_EXCLUDE],
      },
    });
    expect(config.test?.coverage).not.toHaveProperty('thresholds');
  });

  it('keeps the caller plugins, setup files, excludes and thresholds', () => {
    const config = defineAppTestConfig({
      plugins: [reactPlugin],
      setupFiles: ['./src/test/setup.ts'],
      coverageExclude: ['src/types/Api.ts'],
      thresholds: { lines: 51, functions: 41, branches: 38, statements: 49 },
    });
    expect(config.plugins).toEqual([reactPlugin]);
    expect(config.test?.setupFiles).toEqual([
      SHARED_SETUP_FILE,
      './src/test/setup.ts',
    ]);
    expect(config.test?.coverage).toMatchObject({
      exclude: [...DEFAULT_COVERAGE_EXCLUDE, 'src/types/Api.ts'],
      thresholds: { lines: 51, functions: 41, branches: 38, statements: 49 },
    });
  });

  it('deep-merges the test escape hatch over the preset', () => {
    const config = defineAppTestConfig({
      test: {
        environment: 'node',
        testTimeout: 20000,
        css: true,
        maxWorkers: 2,
        exclude: ['e2e/**'],
        coverage: { reporter: ['lcov'] },
      },
    });
    expect(config.test).toMatchObject({
      globals: true,
      environment: 'node',
      testTimeout: 20000,
      css: true,
      maxWorkers: 2,
      setupFiles: [SHARED_SETUP_FILE],
      exclude: ['node_modules/**', 'dist/**', 'e2e/**'],
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json', 'html', 'lcov'],
      },
    });
  });

  it('does not mutate the shared coverage exclude list', () => {
    defineAppTestConfig({ coverageExclude: ['src/generated/**'] });
    expect(DEFAULT_COVERAGE_EXCLUDE).not.toContain('src/generated/**');
  });
});

describe('package exports', () => {
  it.each(['.', './setup', './jsdom'])(
    'publishes %s with a source file that exists',
    (subpath) => {
      const entry = readExport(subpath);
      const source = entry?.['@webbpulse/source'];
      expect(typeof source).toBe('string');
      expect(
        existsSync(
          fileURLToPath(new URL(`../${String(source)}`, import.meta.url))
        )
      ).toBe(true);
      expect(entry?.['import']).toMatch(/^\.\/dist\/.+\.js$/);
    }
  );

  it('names the setup subpath the preset runs', () => {
    expect(SHARED_SETUP_FILE).toBe('@webbpulse/vitest-config/setup');
    expect(readExport('./setup')).toBeDefined();
  });
});
