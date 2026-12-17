# @webbpulse/vitest-config

## 0.1.0

### Minor Changes

- e65c563: First release of `@webbpulse/vitest-config` (PLAT-177, PLAT-537): `defineAppTestConfig` builds a frontend's Vitest configuration with jsdom, Vitest globals, the `src/**/*.{test,spec}.{ts,tsx}` globs and v8 coverage over `src/**` with a shared exclude list, taking the app's `plugins`, extra `setupFiles`, `coverageExclude`, coverage `thresholds` and a `test` escape hatch deep-merged over the preset. `@webbpulse/vitest-config/setup` registers the jest-dom matchers through `@testing-library/jest-dom/vitest`, runs Testing Library's `cleanup` after each test and installs the jsdom shims. `@webbpulse/vitest-config/jsdom` installs an inert `ResizeObserver`, and no-op pointer capture and `scrollIntoView` methods, only where jsdom lacks them, so the `@webbpulse/ui` `Switch` and `Checkbox` render inside a form under jsdom. `vitest`, `@testing-library/jest-dom` and `@testing-library/react` are peer dependencies, with `@vitest/coverage-v8` an optional peer.
