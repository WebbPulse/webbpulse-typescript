import { baseConfig } from '@webbpulse/eslint-config';

export default baseConfig({
  project: ['./tsconfig.json'],
  tsconfigRootDir: import.meta.dirname,
});
