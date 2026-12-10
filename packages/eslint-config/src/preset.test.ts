import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

const eslint = new ESLint({
  cwd: FIXTURES,
  overrideConfigFile: `${FIXTURES}eslint.config.js`,
});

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
};

async function ruleIdsFor(relativePath: string): Promise<string[]> {
  const [result] = await eslint.lintFiles([relativePath]);
  return (result?.messages ?? []).map(
    (message) => message.ruleId ?? UNUSED_DIRECTIVE
  );
}

describe('baseConfig fixtures', () => {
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
