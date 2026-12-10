import { baseConfig } from '../base.js';

export default baseConfig({
  project: ['./tsconfig.json'],
  tsconfigRootDir: import.meta.dirname,
  prettier: true,
});
