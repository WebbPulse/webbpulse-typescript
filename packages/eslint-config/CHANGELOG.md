# @webbpulse/eslint-config

## 0.18.3

### Patch Changes

- 0a8afb2: Update eslint-plugin-jsdoc to 65.9.0.

## 0.18.2

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.18.1

### Patch Changes

- ea8a130: Bump `@sentry/browser` to 11.27.0 in `@webbpulse/error-reporting` and `eslint-plugin-jsdoc` to 65.8.2 in `@webbpulse/eslint-config`.

## 0.18.0

### Minor Changes

- 21b17d5: Add the report-only `webbpulse-perf/no-length-as-total` rule. It reports JSX that renders the `.length` of a `usePagedList`, `useAllPages` or `useInfiniteList` result as a total, beside wording such as "results" or "of", or in a `total` or `count` prop, and points to `formatCount` or `<Count>` from `@webbpulse/api-client`. It is off in every preset; opt in with `'webbpulse-perf/no-length-as-total': 'warn'` for sweeps. `PERF_RULES` now sets report-only rules to `off`, and `PERF_REPORT_ONLY_RULES` lists them.

## 0.17.1

### Patch Changes

- cb2e716: `webbpulse-perf/no-full-drain` now also reports cursor drains whose loop condition is a page counter or `while (true)`: a loop body that reassigns a cursor from an awaited page and exits through a `break` or `return` guarded by a cursor check.

## 0.17.0

### Minor Changes

- 1dcec24: Add `webbpulse-perf/no-full-drain`, on as an error in `reactConfig`. It reports a `while`, `do...while` or `for` loop that follows a `cursor`, `next_cursor`, `nextCursor`, `nextPageToken` or `hasMore` value until it runs out, and a function that calls itself with the next cursor, whether or not a `limit` is set. Show one page with `usePagedList`, or drain on purpose with `useAllPages({ reason })` from `@webbpulse/api-client`. `baseConfig` now also turns on `eslint-comments/require-description`, so every `eslint-disable-next-line` or `eslint-disable-line` must give its reason after `--`. A consumer with a bare disable fails lint after this bump until it adds one.

## 0.16.0

### Minor Changes

- a59100b: Add the `webbpulse-perf` plugin and turn its rules on as errors in `reactConfig`: `no-fetch-in-effect`, `no-interval-polling`, `no-serial-pagination` and `prefer-parallel-reads`. They flag request waterfalls and hand-rolled polling. A product names its own request wrappers with the new `requestCallees` option or the `webbpulse-perf.requestCallees` setting. The plugin is exported as `perfPlugin`, also from the new `./perf` entry point.

## 0.15.0

### Minor Changes

- 0602f87: `reactConfig` now bundles `eslint-plugin-react-hooks` and `eslint-plugin-react-refresh` and turns their rules on without a `plugins` option, so an application's ESLint config is one `reactConfig({ project, tsconfigRootDir, prettier: true })` call. The `plugins` option still works and replaces the bundled plugin of the same name. `baseConfig` and `reactConfig` gain a `prettier` option that adds the `prettier/prettier` rule through `eslint-plugin-prettier`, and a `webExtension` option that adds the WebExtension globals such as `chrome`. Prettier 3 is now a peer dependency.

## 0.14.0

### Minor Changes

- 1b7b097: `baseConfig` now enforces the estate code standards. TSDoc blocks are required, with `@param`, `@returns` and `@throws`, through `eslint-plugin-jsdoc` in TypeScript mode. Type assertions other than `as const` are banned. A disable must name one rule on one line, and a disable that suppresses nothing is an error. `@ts-expect-error` needs a description, and `@ts-ignore` and `@ts-nocheck` are banned. Test files are exempt from the TSDoc rules and may use type assertions. The globs are exported as `TEST_FILES`. Expect new lint errors on upgrade.

### Patch Changes

- 0d70705: Bump the @eslint/js dependency to ^10.0.1. Its recommended set now includes no-useless-assignment, so consumers may see new lint errors.

## 0.13.2

### Patch Changes

- 16cb5dc: Bump the globals dependency to ^17.14.0.
- 8f7d7fb: Bump the eslint-config-prettier dependency to ^10.1.9.

## 0.13.1

### Patch Changes

- aac7059: Raise the typescript-eslint dependency floor to ^8.75.0, which pulls in minimatch 11.0.12 and clears GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4.

## 0.13.0

- Lockstep version bump. No change to this package.

## 0.12.1

- Lockstep version bump. No change to this package.

## 0.12.0

### Minor Changes

- Step the toolchain to TypeScript 6.0, the bridge release before 7. `base.json`
  now states `isolatedModules` explicitly, declarations are emitted by `tsc`
  rather than tsup, and the `typescript-eslint` floor moves to 8.70.0. Emitted
  JavaScript is unchanged.

One line per released version. Packages version in lockstep, so a version that changed nothing here says so. Full detail is in the git history.

## 0.11.0

- Lockstep version bump. No change to this package.

## 0.10.7

- Lockstep version bump. No change to this package.

## 0.10.6

- Lockstep version bump. No change to this package.

## 0.10.5

- Lockstep version bump. No change to this package.

## 0.10.4

- Lockstep version bump. No change to this package.

## 0.10.3

- Lockstep version bump. No change to this package.

## 0.10.2

- Publish the canonical Prettier options as `@webbpulse/eslint-config/prettier`.

## 0.10.1

- Lockstep version bump. No change to this package.

## 0.10.0

- Lockstep version bump. No change to this package.

## 0.9.0

- Lockstep version bump. No change to this package.

## 0.8.0

- Lockstep version bump. No change to this package.

## 0.7.0

- Lockstep version bump. No change to this package.

## 0.6.0

- Lockstep version bump. No change to this package.

## 0.5.0

- Lockstep version bump. No change to this package.

## 0.4.0

- Lockstep version bump. No change to this package.

## 0.3.0

- Widen the `eslint` peer range to `^9.0.0 || ^10.0.0`.

## 0.2.0

- First release of the shared packages.
