import { baseConfig } from '@webbpulse/eslint-config';

export default [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'packages/eslint-config/*.js',
      'packages/eslint-config/fixtures/**',
      'packages/tsconfig/**',
    ],
  },
  ...baseConfig({
    project: ['./tsconfig.eslint.json'],
    tsconfigRootDir: import.meta.dirname,
    files: ['packages/*/src/**/*.ts', 'packages/*/src/**/*.tsx'],
  }),
  {
    files: ['packages/auth/src/auth-client.test.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
    },
  },
];
