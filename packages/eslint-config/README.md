# @webbpulse/eslint-config

Shared ESLint flat configurations.

```js
// eslint.config.js
import { baseConfig } from '@webbpulse/eslint-config/base';

export default baseConfig({
  project: ['./tsconfig.json'],
  tsconfigRootDir: import.meta.dirname,
});
```

`baseConfig` gives type checked TypeScript rules with the `no-unsafe-*` family
and `no-explicit-any` promoted to errors, and `eslint-config-prettier` last.

`reactConfig` layers the React rules on top: `react-hooks/rules-of-hooks`,
`react-hooks/exhaustive-deps` and `react-refresh/only-export-components`. The
`eslint-plugin-react-hooks` and `eslint-plugin-react-refresh` plugins are
dependencies of this package, so an application's whole config is one call:

```js
// eslint.config.js
import { reactConfig } from '@webbpulse/eslint-config/react';

export default reactConfig({
  project: ['./tsconfig.app.json', './tsconfig.node.json'],
  tsconfigRootDir: import.meta.dirname,
  prettier: true,
});
```

The application no longer needs `eslint-plugin-react-hooks`,
`eslint-plugin-react-refresh` or `eslint-plugin-prettier` in its own
`devDependencies`. The older `plugins` option still works: a plugin passed there
replaces the bundled one of the same name, so an existing config keeps linting
unchanged until it is reduced to the single call.

### Options

Both `baseConfig` and `reactConfig` accept:

- `project` and `tsconfigRootDir`: the tsconfig files for the typed rules.
- `files`: the globs the rules apply to, `**/*.ts` and `**/*.tsx` by default.
- `prettier`: when `true`, runs Prettier as the `prettier/prettier` lint rule
  through `eslint-plugin-prettier`, so a formatting difference is a lint error
  and `eslint --fix` formats. `eslint-config-prettier` is always applied, so no
  stylistic rule fights the formatter.
- `webExtension`: when `true`, adds the WebExtension globals (`chrome`,
  `browser`) for a Manifest V3 browser extension.

`reactConfig` also takes `rules`, extra rules applied after the React ones, and
the backward compatible `plugins`.

## Running Prettier

The formatter gate is a separate `format:check` script, `prettier --check .`,
run in CI next to `lint`. It is the source of truth because it covers every file
Prettier formats (CSS, JSON, HTML and Markdown as well as TypeScript), while
ESLint only sees the files it lints. Every consumer keeps that script.

`prettier: true` is optional on top of it. It surfaces formatting in the editor
and lets `eslint --fix` format TypeScript in the same pass, but it does not
replace `format:check`. Both read the same `.prettierrc.json`, so they cannot
disagree.

## Standards rules

`baseConfig` also enforces the estate's code standards:

- **TSDoc.** `eslint-plugin-jsdoc` in TypeScript mode requires a doc block on
  every function declaration, class, method and exported function value, with
  `@param`, `@returns` and `@throws` where they apply. A destructured parameter
  needs no `@param` for its root. `check-tag-names` accepts the TSDoc tags
  (`@remarks`, `@typeParam`, `@defaultValue` and the rest).
- **No casts.** `consistent-type-assertions` allows only `as const`. Narrow with
  `in`, `typeof`, `instanceof` or a type guard instead. `no-non-null-assertion`
  stays off, so `!` is available where the invariant is evident.
- **Scoped disables.** A disable names one rule on one line
  (`eslint-disable-next-line` or `eslint-disable-line`). Block, file and
  unlimited disables are errors, and so is a disable that suppresses nothing.
- **TypeScript directives.** `@ts-expect-error` needs a description;
  `@ts-ignore` and `@ts-nocheck` are banned.

Test files (`*.test.*`, `*.spec.*` and anything under `test/`, `tests/` or
`__tests__/`, exported as `TEST_FILES`) are exempt from the TSDoc rules and may
use type assertions, since test doubles cannot be narrowed into the types they
stand in for.

## Prettier settings

`./prettier` publishes the estate's canonical Prettier options, so every consumer
formats identically instead of drifting in its own `.prettierrc`. Point the
consumer's config file at the export rather than copying the values:

```json
"@webbpulse/eslint-config/prettier"
```

That is the entire contents of a consumer `.prettierrc.json`. Prettier resolves a
string config file as a module reference, so the options arrive from this package
and a change here reaches every consumer on its next version bump.

`arrowParens` is `"always"`. It was the value this repository already used, and it
is Prettier's own default, so it is the setting a new consumer lands on when it
has no config at all.

To override one option for a single consumer, use the object form and spread the
shared config through `extends` instead:

```json
{ "extends": "@webbpulse/eslint-config/prettier", "printWidth": 100 }
```

## ESLint 9 and ESLint 10

The peer range is `^9.0.0 || ^10.0.0`. Both major versions are supported, so a
consumer on either installs without an `overrides` entry.

`@eslint/js` stays pinned to `^9.39.1` as a direct dependency rather than
widening with the peer. That is deliberate: `@eslint/js@10` peer depends on
`eslint@^10`, so widening the range would let npm resolve it under an ESLint 9
consumer and reintroduce the conflict from the other direction. The version 9
package declares no peer dependencies at all, and the recommended rule set it
exports is consumed the same way by both linters, so one pin serves both.

`typescript-eslint` (`^8.46.0`) and `eslint-config-prettier` (`^10.1.8`) already
declare ranges that admit ESLint 10.
