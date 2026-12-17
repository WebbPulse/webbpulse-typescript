import { mergeConfig, type ViteUserConfig } from 'vitest/config';
import type { CoverageV8Options, InlineConfig } from 'vitest/node';

/** The Vite plugins a caller adds, such as its React plugin. */
export type AppTestPlugins = NonNullable<ViteUserConfig['plugins']>;

/** The coverage thresholds a caller gates its suite on. */
export type CoverageThresholds = NonNullable<CoverageV8Options['thresholds']>;

/** What an application passes to {@link defineAppTestConfig}. */
export interface AppTestConfigOptions {
  /** Vite plugins, typically `react()` from the app's own React plugin. */
  plugins?: AppTestPlugins;
  /** Setup files that run after the shared setup, resolved from the app root. */
  setupFiles?: string[];
  /** Coverage exclude globs added to the shared list. */
  coverageExclude?: string[];
  /** Coverage thresholds; none are enforced when omitted. */
  thresholds?: CoverageThresholds;
  /**
   * Any other Vitest options, deep-merged over the preset. Scalars replace the
   * preset's value; arrays are appended to the preset's.
   */
  test?: InlineConfig;
}

/** The module specifier of the shared setup file the preset always runs. */
export const SHARED_SETUP_FILE = '@webbpulse/vitest-config/setup';

/** The coverage exclude globs every application shares. */
export const DEFAULT_COVERAGE_EXCLUDE: readonly string[] = [
  'node_modules/',
  'dist/',
  'src/test/',
  '**/*.d.ts',
  '**/*.config.*',
  '**/coverage/**',
  '**/*.{test,spec}.{ts,tsx}',
  'src/main.tsx',
];

/**
 * Builds the Vitest configuration a WebbPulse frontend runs its unit and
 * component tests with: jsdom, Vitest globals, the shared jest-dom setup, the
 * `src/**` test globs and v8 coverage over `src/**`. The React plugin stays the
 * caller's, since applications differ on `@vitejs/plugin-react` and
 * `@vitejs/plugin-react-swc`.
 *
 * @param options - The application's plugins, setup files, coverage settings
 *   and any further Vitest options.
 * @returns A configuration to export as the default of `vitest.config.ts`.
 */
export function defineAppTestConfig(
  options: AppTestConfigOptions = {}
): ViteUserConfig {
  const coverage: CoverageV8Options & { provider: 'v8' } = {
    provider: 'v8',
    reporter: ['text', 'json', 'html'],
    include: ['src/**/*.{ts,tsx}'],
    exclude: [...DEFAULT_COVERAGE_EXCLUDE, ...(options.coverageExclude ?? [])],
  };
  if (options.thresholds !== undefined) {
    coverage.thresholds = options.thresholds;
  }
  const preset: ViteUserConfig = {
    plugins: options.plugins ?? [],
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: [SHARED_SETUP_FILE, ...(options.setupFiles ?? [])],
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['node_modules/**', 'dist/**'],
      coverage,
    },
  };
  if (options.test === undefined) {
    return preset;
  }
  return mergeConfig(preset, { test: options.test });
}
