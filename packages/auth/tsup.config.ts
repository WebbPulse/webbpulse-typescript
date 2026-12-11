import { defineConfig } from 'tsup';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/browser.ts',
    'src/react.ts',
    'src/react-router.ts',
    'src/panels/index.ts',
    'src/testing.ts',
  ],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
  external: ['react', 'react/jsx-runtime', 'react-router-dom'],
});
