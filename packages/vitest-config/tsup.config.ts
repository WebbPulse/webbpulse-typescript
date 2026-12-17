import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/setup.ts', 'src/jsdom.ts', 'src/pending.ts'],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: false,
  target: 'es2022',
  external: ['vitest', /^vitest\//, /^@testing-library\//],
});
