import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

import { baseConfig, TEST_FILES } from './base.js';
import { PERF_PLUGIN_NAME, PERF_RULES, perfPlugin } from './perf/index.js';

/**
 * The React plugins this package depends on and registers by default.
 *
 * @type {Record<string, import('eslint').ESLint.Plugin>}
 */
const BUNDLED_PLUGINS = {
  'react-hooks': reactHooks,
  'react-refresh': reactRefresh,
  [PERF_PLUGIN_NAME]: perfPlugin,
};

/**
 * The base config plus the react-hooks, react-refresh and `webbpulse-perf`
 * rules. The perf rules are off in test files, where requests are awaited in
 * order on purpose.
 *
 * @param {object} [options]
 * @param {string[]} [options.project] tsconfig paths for the typed rules.
 * @param {string} [options.tsconfigRootDir] directory those paths resolve from.
 * @param {string[]} [options.files] override the files the rules apply to.
 * @param {boolean} [options.prettier] report Prettier formatting differences
 *   as the `prettier/prettier` lint error.
 * @param {boolean} [options.webExtension] add the WebExtension globals, such
 *   as `chrome`, for a browser extension.
 * @param {Record<string, unknown>} [options.plugins] plugins to register in
 *   place of the bundled ones under the same name. Kept for consumers that
 *   still pass their own React plugins; it is no longer needed.
 * @param {string[]} [options.requestCallees] extra call patterns the
 *   `webbpulse-perf` rules treat as requests, such as `listProjects` or
 *   `planning.*`, added to the `fetch` and api-client defaults.
 * @param {Record<string, unknown>} [options.rules] extra rules to apply.
 * @returns {import('typescript-eslint').ConfigArray}
 */
export function reactConfig(options = {}) {
  const {
    plugins = {},
    rules = {},
    requestCallees = [],
    ...baseOptions
  } = options;
  const { files = ['**/*.ts', '**/*.tsx'] } = baseOptions;

  return [
    ...baseConfig(baseOptions),
    {
      files,
      plugins: { ...BUNDLED_PLUGINS, ...plugins },
      settings: { [PERF_PLUGIN_NAME]: { requestCallees } },
      rules: {
        'react-hooks/rules-of-hooks': 'error',
        'react-hooks/exhaustive-deps': 'warn',
        'react-refresh/only-export-components': [
          'warn',
          { allowConstantExport: true },
        ],
        ...PERF_RULES,
        ...rules,
      },
    },
    {
      files: TEST_FILES,
      rules: Object.fromEntries(
        Object.keys(PERF_RULES).map((rule) => [rule, 'off'])
      ),
    },
  ];
}

export default reactConfig;
export { perfPlugin } from './perf/index.js';
