import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react-swc';
import { defineConfig } from 'vitest/config';

/**
 * Points workspace imports at package source rather than dist, so the suite does
 * not depend on build output that does not exist on a clean tree.
 */
const WORKSPACE_SOURCE_ALIAS = {
  '@webbpulse/api-client/react': fileURLToPath(
    new URL('./packages/api-client/src/react.ts', import.meta.url)
  ),
  '@webbpulse/api-client': fileURLToPath(
    new URL('./packages/api-client/src/index.ts', import.meta.url)
  ),
  '@webbpulse/auth': fileURLToPath(
    new URL('./packages/auth/src/index.ts', import.meta.url)
  ),
  '@webbpulse/billing/react': fileURLToPath(
    new URL('./packages/billing/src/react.tsx', import.meta.url)
  ),
  '@webbpulse/billing': fileURLToPath(
    new URL('./packages/billing/src/index.ts', import.meta.url)
  ),
  '@webbpulse/tenancy/react': fileURLToPath(
    new URL('./packages/tenancy/src/react.tsx', import.meta.url)
  ),
  '@webbpulse/tenancy': fileURLToPath(
    new URL('./packages/tenancy/src/index.ts', import.meta.url)
  ),
  '@webbpulse/ui': fileURLToPath(
    new URL('./packages/ui/src/index.ts', import.meta.url)
  ),
  '@webbpulse/vitest-config/setup': fileURLToPath(
    new URL('./packages/vitest-config/src/setup.ts', import.meta.url)
  ),
};

/**
 * Hands vite's oxc transform the root tsconfig that includes the test files, so
 * its lookup never walks past the repo root into an enclosing checkout.
 */
const TEST_TSCONFIG = fileURLToPath(
  new URL('./tsconfig.eslint.json', import.meta.url)
);

/**
 * Hands fast-check the example count and seed the shared Property tests job
 * exports, so a property run replays from the seed its log records.
 */
const PROPERTY_SETUP = fileURLToPath(
  new URL('./vitest.setup.ts', import.meta.url)
);

export default defineConfig({
  test: {
    projects: [
      {
        tsconfig: TEST_TSCONFIG,
        resolve: { alias: WORKSPACE_SOURCE_ALIAS },
        test: {
          name: 'node',
          globals: true,
          environment: 'node',
          setupFiles: [PROPERTY_SETUP],
          include: ['packages/*/src/**/*.test.ts'],
        },
      },
      {
        plugins: [react()],
        tsconfig: TEST_TSCONFIG,
        resolve: { alias: WORKSPACE_SOURCE_ALIAS },
        test: {
          name: 'dom',
          globals: true,
          environment: 'jsdom',
          setupFiles: [PROPERTY_SETUP],
          include: ['packages/*/src/**/*.test.tsx'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['packages/*/src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/index.ts',
        '**/dist/**',
        '**/*.config.ts',
      ],
      thresholds: {
        lines: 60,
        functions: 50,
        branches: 50,
        statements: 60,
      },
    },
  },
});
