# @webbpulse/bundle-budget

A deterministic gate on how much JavaScript and CSS a Vite frontend ships. A
Vite plugin records every emitted chunk during `vite build`, and a CLI fails the
build when a chunk, the initial load, the whole bundle or a route grows past its
budget. Sizes are measured with Node's built-in `node:zlib`; there are no
runtime dependencies, and Vite is an optional peer.

## Usage

Install it as a dev dependency and add the plugin:

```ts
import { bundleBudgetPlugin } from '@webbpulse/bundle-budget';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [bundleBudgetPlugin()],
});
```

Write the budgets next to `vite.config.ts` in `bundle-budget.json`:

```json
{
  "initial": "180 kB",
  "perChunk": "120 kB",
  "total": "600 kB",
  "routes": {
    "SettingsPage": "40 kB",
    "assets/admin-*.js": "60 kB"
  }
}
```

Then check after the build:

```bash
vite build
webbpulse-bundle-budget --summary
```

## CLI contract

The shared CI step in the org `.github` repository calls this exactly, so it is
fixed. That step reports an exceeded budget (exit `1`) as a warning and fails the
job only on exit `2` or a missing CLI.

```
webbpulse-bundle-budget [--config <path>] [--dist <dir>] [--summary]
```

| Flag              | Default              | Meaning                                                                                     |
| ----------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| `--config <path>` | `bundle-budget.json` | The budget file, relative to the working directory.                                         |
| `--dist <dir>`    | `dist`               | The Vite output directory; the manifest is `<dist>/.bundle-budget/manifest.json`.           |
| `--summary`       | off                  | Also append the report to the file `$GITHUB_STEP_SUMMARY` names, when that variable is set. |

The report is always printed to standard output as a markdown table.

| Exit code | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| `0`       | Every budget is within its limit.                                               |
| `1`       | At least one budget is exceeded.                                                |
| `2`       | Bad arguments, a missing or invalid config, or a missing or malformed manifest. |

A missing manifest usually means the plugin is not in the Vite config, or the
check ran before `vite build`.

## Budgets

Every budget is compared against **brotli** bytes, since that is what a CDN
serves to current browsers. The limit is inclusive: a chunk exactly at its
budget passes.

| Key        | Required | What it limits                                                                                                                                        |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initial`  | yes      | Each entry chunk plus its static-import closure: every chunk it imports statically, transitively, and the CSS Vite links for them. Checked per entry. |
| `perChunk` | yes      | Any single JavaScript chunk or CSS file. Every chunk over it is listed.                                                                               |
| `total`    | yes      | Every JavaScript chunk and CSS file together.                                                                                                         |
| `routes`   | no       | An object from glob to size. See below.                                                                                                               |

Sizes are byte counts or strings: `B`, `kB` and `MB` are powers of 1000, as Vite
prints them, while `KiB` and `MiB` are powers of 1024. Units are
case-insensitive, so `"180 kB"`, `"180kb"` and `180000` are the same budget.

Unknown keys are rejected so a misspelt budget fails instead of guarding
nothing. A `$schema` key is allowed.

### Route budgets

A route glob is matched against each chunk's name (such as `SettingsPage`, the
name Rollup gives a lazily imported module) and its file name (such as
`assets/settings-AbC123.js`). `**` crosses `/`, `*` and `?` do not.

A route's size is what navigating to it costs on top of the initial load: the
matching chunk plus its static-import closure, minus every file an entry already
loaded. When several chunks match, the largest is reported. A glob that matches
no chunk fails, because a stale route budget would otherwise guard nothing.

## Manifest

The plugin writes `<outDir>/.bundle-budget/manifest.json` in the `writeBundle`
hook of production builds. It lands inside the build output, so exclude
`.bundle-budget/` from the deploy upload if you do not want it served.

```json
{
  "version": 1,
  "chunks": [
    {
      "name": "index",
      "fileName": "assets/index-AbC123.js",
      "kind": "js",
      "isEntry": true,
      "isDynamicEntry": false,
      "imports": ["assets/vendor-DeF456.js", "assets/index-GhI789.css"],
      "dynamicImports": ["assets/settings-JkL012.js"],
      "raw": 412345,
      "gzip": 131072,
      "brotli": 112233
    }
  ]
}
```

One entry per emitted JavaScript chunk and CSS file, sorted by file name.
`imports` are the static JavaScript imports followed by the CSS Vite links for
the chunk, because both load before it runs. Other assets such as images and
fonts are not recorded. `gzip` is the default gzip level and `brotli` the
default brotli quality.

## Library API

The core is pure and exported for tests and custom tooling: `measure`,
`collectManifest`, `parseManifest`, `initialClosure`, `parseSize`,
`parseConfig`, `checkBudgets` and `renderMarkdown`, plus `run`, the CLI with its
effects injected, and its `EXIT` codes. Invalid input throws
`BudgetConfigError`, `ManifestError` or `SizeError`.
