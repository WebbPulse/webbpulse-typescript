# @webbpulse/app-shell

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
