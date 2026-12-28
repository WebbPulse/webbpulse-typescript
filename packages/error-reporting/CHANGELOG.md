# @webbpulse/error-reporting

## 0.1.2

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.1.1

### Patch Changes

- ea8a130: Bump `@sentry/browser` to 11.27.0 in `@webbpulse/error-reporting` and `eslint-plugin-jsdoc` to 65.8.2 in `@webbpulse/eslint-config`.

## 0.1.0

### Minor Changes

- c382e86: First release of `@webbpulse/error-reporting` (PLAT-296): an opt-in browser error reporter on `@sentry/browser` 11.25.0, pointed at a Spanwake DSN the app passes in. `initErrorReporter` does nothing without a DSN; with one it initializes the SDK with every `dataCollection` category off (the SDK 11 form of `sendDefaultPii: false`), a `beforeSend` that strips the user, IP, cookies, headers, request data and query string, a `beforeBreadcrumb` that drops console breadcrumbs and strips URLs, a `beforeSendSpan` and `beforeSendTransaction` that strip URLs from spans and transactions, no session replay, and tracing only when `tracesSampleRate` is given. `captureError` is a no-op until reporting is on.
