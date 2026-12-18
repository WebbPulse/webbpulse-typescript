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

## Empty-value text while pending

`@webbpulse/vitest-config/pending` catches a component that says its data is
empty, such as "No project" or "Unknown", before the data has arrived
(PLAT-736). It is opt-in: it runs only in the tests that call it.

```tsx
import { expectNoPlaceholderWhilePending } from '@webbpulse/vitest-config/pending';

it('shows a loading state until the projects arrive', async () => {
  await expectNoPlaceholderWhilePending(<ProjectPicker />, {
    renderOptions: { wrapper: Providers },
  });
});
```

`expectNoPlaceholderWhilePending` replaces the global `fetch` with one that
never settles (it rejects only when the request is aborted), renders the
component, waits past the 150 ms loading-indicator show delay, and fails if any
element's whole text is empty-value text. It advances Vitest's fake timers when
the test has them installed, and waits in real time otherwise. The global
`fetch` is restored before it returns. It intercepts `fetch` only, so it works
with any client built on it.

`reportPlaceholderWhilePending` does the same but logs each match with
`console.warn` and returns `{ matches, result }` instead of failing, for
sweeping a page before making the check a gate. `findPlaceholderText` runs the
match on an element you already rendered.

### Mocked API modules

A test that mocks its API modules with `vi.mock` never calls `fetch`, so the
fetch swap holds nothing pending (PLAT-749). Return a pending gate's promise
from the mocked call and pass the gate as `pending`:

```tsx
import {
  createPendingGate,
  expectNoPlaceholderWhilePending,
} from '@webbpulse/vitest-config/pending';
import { listProjects, type Project } from '../api/projects';

vi.mock('../api/projects');

it('shows a loading state until the projects arrive', async () => {
  const gate = createPendingGate<Project[]>();
  vi.mocked(listProjects).mockReturnValue(gate.promise);
  const result = await expectNoPlaceholderWhilePending(<ProjectPicker />, {
    pending: gate,
  });
  gate.release([{ id: 'p1', name: 'Roadmap' }]);
  expect(await result.findByText('Roadmap')).toBeInTheDocument();
});
```

`createPendingGate<T>()` returns `{ promise, settled, release(value),
reject(error) }`. With `pending`, the helpers leave the global `fetch` alone and
fail if a gate has already settled, since the check would then not see a
loading state. Pass a list of gates when the component makes several calls.
The show delay and fake-timer handling are the same as on the fetch path.

| Option          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `pendingText`   | Patterns that replace `DEFAULT_PLACEHOLDER_PATTERNS`.             |
| `extraText`     | Exact strings that also count, case-sensitive.                    |
| `cellDash`      | Whether a cell holding only a dash counts. Defaults to true.      |
| `showDelayMs`   | The show delay to wait past. Defaults to `DEFAULT_SHOW_DELAY_MS`. |
| `renderOptions` | Passed to Testing Library's `render`, such as `wrapper`.          |
| `pending`       | A gate or list of gates to rely on instead of the fetch swap.     |

By default it flags an element whose whole text is "No" followed by one to
three words ("No project", "No open issues"), "Unknown", "None", "N/A", or a
table, grid or description cell holding only a dash.
