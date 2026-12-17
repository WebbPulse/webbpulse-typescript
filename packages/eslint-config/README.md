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

`reactConfig` also takes `rules`, extra rules applied after the React ones,
`requestCallees`, extra call patterns for the `webbpulse-perf` rules, and the
backward compatible `plugins`.

## Performance rules

`reactConfig` registers the `webbpulse-perf` plugin, shipped inside this
package, and turns five of its six rules on as `error`. They catch the data
loading shapes that made Standupless pages slow (STUP-1009). They are off in
test files. The sixth, `no-length-as-total`, is report-only and off in every
preset; see [Report-only rules](#report-only-rules).

Every rule except `no-full-drain` looks only at request calls, and only at
reads. A request call is one that matches a callee pattern; a write is never
reported. `no-full-drain` looks at the shape of the loop instead, so it also
catches a drain through a product wrapper that no callee pattern names.

- **`webbpulse-perf/no-fetch-in-effect`.** A read started from a `useEffect`,
  `useLayoutEffect` or `useInsertionEffect` callback, directly, in an
  immediately invoked function, or through a local helper or `useCallback` the
  effect calls. Event handlers, timers and subscriptions the effect only
  registers are not followed. Read through `usePolledQuery` or the product's
  query hook instead.
- **`webbpulse-perf/no-full-drain`.** Code that follows a cursor until it
  runs out: a `while`, `do...while` or `for` loop that awaits something and
  whose condition reads a `cursor`, `next_cursor`, `nextCursor`,
  `nextPageToken` or `hasMore` value (directly or as a property, such as
  `page.next_cursor`) that the loop reassigns, or a function that calls itself
  with the next cursor. It reports whether or not the request sets a `limit`.
  Show one page at a time with `usePagedList` from `@webbpulse/api-client`.
  When a feature truly needs every page, such as an export, drain through
  `useAllPages({ reason })` from the same package, which is the only sanctioned
  drain and is never reported. A loop that drains without a `limit` is also
  reported by `no-serial-pagination`; see below.
- **`webbpulse-perf/no-interval-polling`.** A `setInterval`, or a `setTimeout`
  that reschedules the function it runs in, whose callback starts a read, in a
  `.tsx` or `.jsx` file or inside a component or hook. A clock tick that only
  sets state is fine. Use `usePolledQuery`'s `intervalMs`, which shares the
  read, backs off and pauses while the page is hidden.
- **`webbpulse-perf/no-serial-pagination`.** An awaited read inside a loop
  whose arguments take a cursor the previous iteration read out of the response
  (a property or binding named like `cursor`, `next`, `token`, `after`,
  `offset` or `page`). A call that already passes a page size (`limit`,
  `pageSize`, `page_size`, `perPage`) is left alone. Read with one large
  `limit`, or add a server aggregate.

  A cursor loop that drains without a `limit` gets both reports, with
  different messages: `no-full-drain` on the loop, because it reads to the
  end, and `no-serial-pagination` on the request, because each page is small.
  Each points at a separate fix. A drain kept on purpose passes a large
  `limit`, which clears `no-serial-pagination`, and carries one
  `no-full-drain` disable with its reason.

- **`webbpulse-perf/prefer-parallel-reads`.** Two or more consecutive
  statements that each await a read, when no later call uses a name an earlier
  statement bound. Any other statement between them ends the run. Start them
  together with `Promise.all`.

### Report-only rules

A new rule starts report-only (PLAT-726): it ships in the plugin but stays
`off` in every preset, so `--max-warnings 0` never fails on it. It is turned on
in a preset in a later release, once sweeps come back clean.

- **`webbpulse-perf/no-length-as-total`.** JSX that renders the `.length` of
  a `usePagedList`, `useAllPages` or `useInfiniteList` result as a count:
  beside total-like wording (`results`, `items`, `total`, `of`, `found`,
  `showing`), passed to a prop whose name contains `total` or `count`
  (`<Count total={items.length}>` included), or given as `formatCount`'s
  `total`. It
  follows the result whole (`list.items.length`) or destructured
  (`const { items } = usePagedList(...)`). Those rows hold only the pages
  loaded so far, so the number undercounts the collection. Render the server
  total with `formatCount` or `<Count>` from `@webbpulse/api-client`
  (PLAT-744), and pass `.length` only as their `loadedCount`, which is never
  reported. Local arrays and comparisons or conditionals such as
  `items.length > 0` are never reported either.

To sweep a product for it, opt in with `warn`, either for one run:

```sh
npx eslint . --rule '{"webbpulse-perf/no-length-as-total": "warn"}'
```

or in the product's config while the sweep is in progress:

```js
reactConfig({ rules: { 'webbpulse-perf/no-length-as-total': 'warn' } });
```

Keep it at `warn`, and leave `--max-warnings 0` out of the sweep run, until the
rule is promoted in a preset.

### Request callees

A callee pattern is `name` for a bare call or `object.name` for a method call,
where `object` is the receiver's last name (`client` in `this.client.get()`),
and `*` matches any run of identifier characters. The defaults are `fetch`
(also through `window`, `globalThis` and `self`) and the
`@webbpulse/api-client` request methods (`request`, `get`, `post`, `put`,
`patch`, `delete`) on a receiver named `api`, `client` or anything ending in
`Client`.

A product whose API calls go through its own wrapper functions names them:

```js
export default reactConfig({
  project: ['./tsconfig.app.json'],
  tsconfigRootDir: import.meta.dirname,
  requestCallees: ['list*', 'get*', 'planning.*'],
});
```

That sets the `webbpulse-perf.requestCallees` setting, which a config can also
set directly. Its patterns are added to the defaults. A request is a write, and
never reported, when its name matches a write pattern (`post`, `create*`,
`update*`, `delete*`, `accept*`, `verify*` and the rest of
`DEFAULT_WRITE_CALLEES`), when it is `request` with a method other than a
literal `GET` or `HEAD`, or when an options argument sets a `method` other than
a literal `GET` or `HEAD`. Add product write names with
`webbpulse-perf.writeCallees`:

```js
{
  settings: {
    'webbpulse-perf': {
      requestCallees: ['list*', 'get*'],
      writeCallees: ['publish*'],
    },
  },
}
```

### Turning a rule off on one line

A disable names the one rule on the one line, as every disable must:

```ts
// eslint-disable-next-line webbpulse-perf/prefer-parallel-reads -- the second read needs the session the first refreshes
```

The text after `--` is required: a disable without a description is an error
(see Scoped disables below). For a drain kept on purpose, the disable sits on
the line before the loop:

```ts
// eslint-disable-next-line webbpulse-perf/no-full-drain -- the CSV export needs every row
do {
  const page = await listRows(workspaceId, { cursor, limit: 500 });
  rows.push(...page.rows);
  cursor = page.next_cursor;
} while (cursor !== null);
```

Prefer `useAllPages({ reason: 'export' })` over the disable wherever a hook
can do the read.

To turn one off for a whole product, pass it through `rules`:

```js
reactConfig({ rules: { 'webbpulse-perf/no-fetch-in-effect': 'off' } });
```

### Using the plugin outside the React preset

The plugin is exported as `perfPlugin` from the package root, from `./react`
and from `./perf`, with `PERF_RULES` (every rule at `error`, except the
report-only rules at `off`), so a
configuration that does not use `reactConfig` can register it:

```js
import { PERF_RULES, perfPlugin } from '@webbpulse/eslint-config/perf';

export default [
  {
    files: ['src/**/*.ts'],
    plugins: { 'webbpulse-perf': perfPlugin },
    rules: PERF_RULES,
  },
];
```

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
  Every disable gives its reason after `--`
  (`eslint-comments/require-description`).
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
