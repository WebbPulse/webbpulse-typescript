import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

/**
 * Builds an ESLint instance over the fixtures with one fixture config file.
 *
 * @param configFile the config file name inside the fixtures directory.
 * @returns the configured ESLint instance.
 */
function eslintWith(configFile: string): ESLint {
  return new ESLint({
    cwd: FIXTURES,
    overrideConfigFile: `${FIXTURES}${configFile}`,
  });
}

const eslint = eslintWith('eslint.config.js');
const reactEslint = eslintWith('react.config.js');
const reactPluginsEslint = eslintWith('react-plugins.config.js');
const extensionEslint = eslintWith('extension.config.js');
const basePrettierEslint = eslintWith('base-prettier.config.js');

const COLD_LINT = { timeout: 30_000 };

const CONDITIONAL_HOOK = 'react/conditional-hook.ts';
const SERIAL_PAGES = 'react/serial-pages.ts';
const FULL_DRAIN = 'react/full-drain.ts';
const FORMATTED = 'prettier/formatted.ts';
const MISFORMATTED_SOURCE =
  'export const settings = {enabled:true,retries:3}\n';

const UNUSED_DIRECTIVE = 'unused-disable-directive';

const EXPECTED_FAILURES: Record<string, string> = {
  'require-jsdoc.ts': 'jsdoc/require-jsdoc',
  'require-jsdoc-arrow.ts': 'jsdoc/require-jsdoc',
  'require-param.ts': 'jsdoc/require-param',
  'require-returns.ts': 'jsdoc/require-returns',
  'require-throws.ts': 'jsdoc/require-throws',
  'check-tag-names.ts': 'jsdoc/check-tag-names',
  'type-assertion.ts': '@typescript-eslint/consistent-type-assertions',
  'ts-ignore.ts': '@typescript-eslint/ban-ts-comment',
  'ts-expect-error-bare.ts': '@typescript-eslint/ban-ts-comment',
  'unlimited-disable.ts':
    '@eslint-community/eslint-comments/no-unlimited-disable',
  'block-disable.ts': '@eslint-community/eslint-comments/no-use',
  'unused-disable.ts': UNUSED_DIRECTIVE,
  'bare-disable.ts': '@eslint-community/eslint-comments/require-description',
};

async function ruleIdsFor(
  relativePath: string,
  linter: ESLint = eslint
): Promise<string[]> {
  const [result] = await linter.lintFiles([relativePath]);
  return (result?.messages ?? []).map(
    (message) => message.ruleId ?? UNUSED_DIRECTIVE
  );
}

async function ruleIdsForText(
  linter: ESLint,
  source: string
): Promise<string[]> {
  const [result] = await linter.lintText(source, {
    filePath: `${FIXTURES}${FORMATTED}`,
  });
  return (result?.messages ?? []).map(
    (message) => message.ruleId ?? UNUSED_DIRECTIVE
  );
}

describe('baseConfig fixtures', COLD_LINT, () => {
  it('has a failing fixture for every expectation and no others', () => {
    expect(readdirSync(`${FIXTURES}fail`).sort()).toEqual(
      Object.keys(EXPECTED_FAILURES).sort()
    );
  });

  it.each(readdirSync(`${FIXTURES}pass`))('passes pass/%s', async (file) => {
    expect(await ruleIdsFor(`pass/${file}`)).toEqual([]);
  });

  it.each(Object.entries(EXPECTED_FAILURES))(
    'fails fail/%s with %s',
    async (file, ruleId) => {
      expect(await ruleIdsFor(`fail/${file}`)).toContain(ruleId);
    }
  );
});

describe('reactConfig', COLD_LINT, () => {
  it('enables the react-hooks rules without plugins being passed', async () => {
    expect(await ruleIdsFor(CONDITIONAL_HOOK, reactEslint)).toContain(
      'react-hooks/rules-of-hooks'
    );
  });

  it('still accepts the React plugins passed in through plugins', async () => {
    expect(await ruleIdsFor(CONDITIONAL_HOOK, reactPluginsEslint)).toContain(
      'react-hooks/rules-of-hooks'
    );
  });

  it('reports an unlimited cursor drain as both a drain and serial pages', async () => {
    expect(await ruleIdsFor(SERIAL_PAGES, reactEslint)).toEqual([
      'webbpulse-perf/no-full-drain',
      'webbpulse-perf/no-serial-pagination',
    ]);
  });

  it('reports full drains as errors and leaves useAllPages and described disables alone', async () => {
    const [result] = await reactEslint.lintFiles([FULL_DRAIN]);
    const messages = result?.messages ?? [];
    expect(
      messages.map(({ ruleId, line, severity }) => ({ ruleId, line, severity }))
    ).toEqual([
      { ruleId: 'webbpulse-perf/no-full-drain', line: 23, severity: 2 },
      { ruleId: 'webbpulse-perf/no-full-drain', line: 45, severity: 2 },
    ]);
  });

  it.each([
    'no-fetch-in-effect',
    'no-full-drain',
    'no-interval-polling',
    'no-serial-pagination',
    'prefer-parallel-reads',
  ])('turns webbpulse-perf/%s on as an error', async (rule) => {
    const config: unknown =
      await reactEslint.calculateConfigForFile(CONDITIONAL_HOOK);
    expect(config).toHaveProperty(['rules', `webbpulse-perf/${rule}`], [2]);
  });

  it('turns the webbpulse-perf rules off in test files', async () => {
    const config: unknown =
      await reactEslint.calculateConfigForFile('react/hook.test.ts');
    expect(config).toHaveProperty(
      ['rules', 'webbpulse-perf/prefer-parallel-reads'],
      [0]
    );
  });

  it('turns the react-refresh rule on', async () => {
    const config: unknown =
      await reactEslint.calculateConfigForFile(CONDITIONAL_HOOK);
    expect(config).toHaveProperty([
      'rules',
      'react-refresh/only-export-components',
    ]);
  });
});

describe('prettier option', COLD_LINT, () => {
  it('reports misformatted code from reactConfig', async () => {
    expect(await ruleIdsForText(reactEslint, MISFORMATTED_SOURCE)).toContain(
      'prettier/prettier'
    );
  });

  it('reports misformatted code from baseConfig', async () => {
    expect(
      await ruleIdsForText(basePrettierEslint, MISFORMATTED_SOURCE)
    ).toContain('prettier/prettier');
  });

  it('passes formatted code', async () => {
    expect(await ruleIdsFor(FORMATTED, reactEslint)).toEqual([]);
  });

  it('is off by default', async () => {
    expect(
      await ruleIdsForText(reactPluginsEslint, MISFORMATTED_SOURCE)
    ).not.toContain('prettier/prettier');
  });
});

describe('webExtension option', COLD_LINT, () => {
  it('adds the chrome global', async () => {
    const config: unknown =
      await extensionEslint.calculateConfigForFile(CONDITIONAL_HOOK);
    expect(config).toHaveProperty(['languageOptions', 'globals', 'chrome']);
  });

  it('leaves the chrome global out by default', async () => {
    const config: unknown =
      await reactEslint.calculateConfigForFile(CONDITIONAL_HOOK);
    expect(config).not.toHaveProperty(['languageOptions', 'globals', 'chrome']);
  });
});
