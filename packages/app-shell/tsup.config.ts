import { defineConfig } from 'tsup';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/theme.ts',
    'src/legal.tsx',
    'src/meta.ts',
    'src/time.tsx',
    'src/react-router.tsx',
    'src/react-router-lean.tsx',
  ],
  format: ['esm'],
  dts: false,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
  external: ['react', 'react/jsx-runtime', 'react-router-dom'],
});
