# @webbpulse/vitest-config

The shared Vitest preset for WebbPulse frontends (PLAT-177). It turns each
app's `vitest.config.ts` into one call, and ships the setup file every app
copied: the jest-dom matchers, Testing Library cleanup after each test, and the
jsdom shims the Radix-based `@webbpulse/ui` controls need (PLAT-537).

## Install

```bash
npm install --save-dev @webbpulse/vitest-config vitest @vitest/coverage-v8 \
  @testing-library/jest-dom @testing-library/react jsdom
```

`vitest`, `@testing-library/jest-dom` and `@testing-library/react` are peer
dependencies, so the app keeps its own versions. `@vitest/coverage-v8` is an
optional peer, needed only when the app runs with `--coverage`.

## Use

```ts
import react from '@vitejs/plugin-react-swc';
import { defineAppTestConfig } from '@webbpulse/vitest-config';

export default defineAppTestConfig({ plugins: [react()] });
```

The React plugin stays the app's, since apps differ on `@vitejs/plugin-react`
and `@vitejs/plugin-react-swc`.

### What the preset sets

- `environment: 'jsdom'` and `globals: true`.
- `setupFiles` starts with `@webbpulse/vitest-config/setup`; an app's own
  `setupFiles` run after it.
- `include: ['src/**/*.{test,spec}.{ts,tsx}']`, and `exclude` of
  `node_modules/**` and `dist/**`.
- v8 coverage over `src/**/*.{ts,tsx}` with the `text`, `json` and `html`
  reporters, excluding `DEFAULT_COVERAGE_EXCLUDE`: `node_modules/`, `dist/`,
  `src/test/`, declaration files, config files, `coverage/`, test files and
  `src/main.tsx`. No thresholds are enforced unless the app passes them.

### Options

| Option            | What it does                                                |
| ----------------- | ----------------------------------------------------------- |
| `plugins`         | Vite plugins, typically the app's React plugin.             |
| `setupFiles`      | The app's own setup files, run after the shared one.        |
| `coverageExclude` | Globs appended to the shared coverage exclude list.         |
| `thresholds`      | Coverage thresholds, such as `{ lines: 51, branches: 38 }`. |
| `test`            | Any other Vitest option, deep-merged over the preset.       |

`test` merges with Vite's `mergeConfig`: a scalar such as `environment`,
`testTimeout`, `css` or `maxWorkers` replaces the preset's value, and an array
such as `exclude` or `coverage.reporter` is appended to the preset's.

```ts
export default defineAppTestConfig({
  plugins: [react()],
  setupFiles: ['./src/test/setup.ts'],
  coverageExclude: ['src/types/Api.ts'],
  thresholds: { lines: 51, functions: 41, branches: 38, statements: 49 },
  test: { css: true, exclude: ['e2e/**'] },
});
```

## The shared setup

`@webbpulse/vitest-config/setup` imports `@testing-library/jest-dom/vitest`,
registers Testing Library's `cleanup` in `afterEach` (so it runs even with
`globals: false`, where Testing Library cannot register it itself), and imports
`@webbpulse/vitest-config/jsdom`. The preset adds it for you; an app that keeps
its own config can list it in `setupFiles` directly.

For the jest-dom matcher types, add the setup to the app's test types:

```json
{
  "compilerOptions": {
    "types": ["vitest/globals", "@webbpulse/vitest-config/setup"]
  }
}
```

## The jsdom shims

`@webbpulse/vitest-config/jsdom` fills the browser APIs jsdom lacks and the
Radix primitives behind `@webbpulse/ui` call:

- `ResizeObserver`, as an observer that never reports. Radix's `useSize` calls
  it whenever a `Switch` or `Checkbox` sits in a form, which is what failed
  with `ReferenceError: ResizeObserver is not defined`.
- `Element.prototype.hasPointerCapture` (answers false),
  `setPointerCapture`, `releasePointerCapture` and `scrollIntoView` (no-ops),
  which Radix Select calls.

Each shim is installed only when its API is missing, so a real implementation,
or an app's own stub, is left alone. Apps that do not use the preset can add
just the shims:

```ts
export default defineConfig({
  test: { setupFiles: ['@webbpulse/vitest-config/jsdom'] },
});
```

`installJsdomShims` and `InertResizeObserver` are exported from that entry for
tests that remove and reinstall them.
