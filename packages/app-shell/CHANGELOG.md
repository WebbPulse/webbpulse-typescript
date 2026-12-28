# @webbpulse/app-shell

## 0.7.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.7.0

### Minor Changes

- Add `LeanRouteErrorBoundary` in `@webbpulse/app-shell/react-router/lean` (PLAT-828): the route error boundary with a required `fallback`, in an entry that never imports `RouteErrorFallback` or `DEFAULT_ROUTE_ERROR_COPY`, so a product that draws its own fallbacks leaves the default copy out of its bundle. It takes `reloadingFallback`, `resetKey`, `onError` and `recoverChunk` as before, and the entry also exports `summarizeRouteError` and the fallback prop types. `RouteErrorBoundary` is now built on it with no API change, and `@webbpulse/app-shell/react-router` re-exports the lean boundary too.

## 0.6.0

### Minor Changes

- f2f90e0: `RouteErrorBoundary` and `RouteErrorElement` from `@webbpulse/app-shell/react-router` can now run unstyled and without the package's copy: the fallback is handed the thrown `error` beside `kind`, `status`, `reloading` and `retry`, and a new `reloadingFallback` prop, an element or a function returning one, draws the screen shown while a chunk reload is on its way. `RouteErrorBoundary` also takes an optional `resetKey` that overrides the pathname it resets on.

## 0.5.0

### Minor Changes

- 70c85d5: Add `@webbpulse/app-shell/time`: `formatRelative` and `formatDateTime` on `Intl.RelativeTimeFormat` and `Intl.DateTimeFormat`, with injectable `now`, `locale` and `timeZone`; `relativeDistance` for the same thresholds without wording; `useNow(intervalMs)`, one shared timer per interval that runs only while read; and a `RelativeTime` `<time>` element kept current by it.

## 0.4.0

### Minor Changes

- 60ee25a: Add `@webbpulse/app-shell/meta`: `createDocumentMeta(site)` binds `useDocumentMeta`, a `DocumentMetaSink` context for prerender collection, and `canonicalUrl`, `documentTitle` and `resolveMeta` helpers to one site. The hook upserts the title, description, Open Graph, Twitter, canonical and robots tags, removes the canonical link for `noindex` pages, normalises trailing slashes, and can restore the previous head on unmount with `restoreOnUnmount`.

## 0.3.1

### Patch Changes

- 86aa9f2: Trim hyphens from `legalSectionId` results in linear time instead of with a backtracking regular expression.

## 0.3.0

### Minor Changes

- fec4f9e: Add `@webbpulse/app-shell/react-router` and `LegalFooter` (PLAT-484). `RouteErrorBoundary` keys the error boundary to the pathname, and `RouteErrorElement` is a data router `errorElement` that tells a 404 response from other responses, chunk failures and other errors, and joins one chunk reload. Neither shows the thrown error's text: `RouteErrorFallback` draws its words from a `copy` prop over `DEFAULT_ROUTE_ERROR_COPY`, and a custom `fallback` receives only `{ kind, status, reloading, retry }`. `react-router-dom` 7 is an optional peer dependency. `@webbpulse/app-shell/legal` gains `LegalFooter`, a footer whose labelled nav links the legal pages, with `renderLink` for router links.

## 0.2.2

### Patch Changes

- 3999621: `LegalPage` now accepts any React node as `title`, so a product can style part of the heading, such as an accent word, instead of only the whole `<h1>` through `classNames.title`. String titles render exactly as before, so no consumer change is needed.

## 0.2.1

### Patch Changes

- Document that the LegalSection clause marker sits beside the heading rather than wrapping it.

## 0.2.0

### Minor Changes

- 03650bf: Add `@webbpulse/app-shell/legal`: a headless frame for terms, privacy and refund pages (`LegalPage`, `LegalSection`, `LegalList`, `ContactLink`, `legalSectionId`) and the `LegalAcceptance` record type.

## 0.1.0

### Minor Changes

- 6d63c50: First release of `@webbpulse/app-shell`: `isChunkLoadError`, `reloadOnceForChunkError`, `joinChunkReload`, `installChunkRecovery`, `lazyWithRecovery` with `preload()`, and a headless `ErrorBoundary` with a `fallback` render prop, `resetKey` and `onError`, hoisted from Standupless, CarModPicker and Portfolio (PLAT-159).
- ee81cfb: Add the `@webbpulse/app-shell/theme` entry: `createThemeStore`, `useTheme` and `themeBootScript`, a persisted system, light or dark preference on `useSyncExternalStore` with cross-tab sync, `prefers-color-scheme`, the theme-color meta and an SSR snapshot, hoisted from Standupless, Portfolio and Terraform (PLAT-160).
