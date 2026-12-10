import { reactConfig } from '../react.js';

export default reactConfig({
  project: ['./tsconfig.json'],
  tsconfigRootDir: import.meta.dirname,
  webExtension: true,
});
