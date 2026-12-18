# @webbpulse/vitest-config

## 0.3.0

### Minor Changes

- bde7ffc: Add `createPendingGate` and a `pending` option to `expectNoPlaceholderWhilePending` and `reportPlaceholderWhilePending`, so tests that mock their API modules with `vi.mock` can hold a call pending through a gate's promise instead of the global `fetch` swap. The fetch path, the 150 ms show delay and fake-timer handling are unchanged (PLAT-749).

## 0.2.0

### Minor Changes

- 6fe6271: Add `@webbpulse/vitest-config/pending`: `expectNoPlaceholderWhilePending` renders a component with every `fetch` held pending, waits past the 150 ms show delay and fails if empty-value text such as "No project", "Unknown", "None", "N/A" or a whole-cell dash appears; `reportPlaceholderWhilePending` logs the matches instead of failing, and `findPlaceholderText` runs the match on a rendered element. The patterns are configurable (PLAT-736).

## 0.1.0

### Minor Changes

- e65c563: First release of `@webbpulse/vitest-config` (PLAT-177, PLAT-537): `defineAppTestConfig` builds a frontend's Vitest configuration with jsdom, Vitest globals, the `src/**/*.{test,spec}.{ts,tsx}` globs and v8 coverage over `src/**` with a shared exclude list, taking the app's `plugins`, extra `setupFiles`, `coverageExclude`, coverage `thresholds` and a `test` escape hatch deep-merged over the preset. `@webbpulse/vitest-config/setup` registers the jest-dom matchers through `@testing-library/jest-dom/vitest`, runs Testing Library's `cleanup` after each test and installs the jsdom shims. `@webbpulse/vitest-config/jsdom` installs an inert `ResizeObserver`, and no-op pointer capture and `scrollIntoView` methods, only where jsdom lacks them, so the `@webbpulse/ui` `Switch` and `Checkbox` render inside a form under jsdom. `vitest`, `@testing-library/jest-dom` and `@testing-library/react` are peer dependencies, with `@vitest/coverage-v8` an optional peer.
