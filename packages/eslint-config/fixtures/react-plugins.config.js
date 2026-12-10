import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

import { reactConfig } from '../react.js';

export default reactConfig({
  project: ['./tsconfig.json'],
  tsconfigRootDir: import.meta.dirname,
  plugins: { 'react-hooks': { ...reactHooks }, 'react-refresh': reactRefresh },
});
