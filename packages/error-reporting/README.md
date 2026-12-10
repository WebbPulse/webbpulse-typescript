# @webbpulse/error-reporting

Opt-in browser error reporting for WebbPulse frontends (PLAT-296). It wraps
`@sentry/browser`, pinned to an exact 11.x release, and sends errors to the
Spanwake (WebbPulse Observability) DSN the app passes in. It lives in its own
package so that apps which do not report errors never install the SDK.

## Turning it on

```ts
import { captureError, initErrorReporter } from '@webbpulse/error-reporting';

initErrorReporter({
  dsn: import.meta.env.VITE_SPANWAKE_DSN,
  environment: import.meta.env.MODE,
  release: import.meta.env.VITE_RELEASE,
});

try {
  risky();
} catch (error) {
  captureError(error, { area: 'billing' });
}
```

Importing the package does nothing. `initErrorReporter` initializes the SDK
only when `dsn` is a non-empty string; with no DSN it returns a disabled
reporter, and `captureError` stays a no-op.

## Defaults

- `dataCollection` turns off every category (user info, cookies, headers,
  bodies, query parameters, GraphQL payloads, stack frame variables), the SDK
  11 replacement for `sendDefaultPii: false`.
- `beforeSend` drops the user, and with it the IP address, plus request
  bodies, cookies, headers, environment and query string. Only the request URL
  is kept, without its query string or fragment. `scrubEvent` is exported for
  apps that add their own hooks.
- `beforeBreadcrumb` drops console breadcrumbs and strips the query string
  and fragment from breadcrumb `url`, `from` and `to`. `scrubEvent` does the
  same to breadcrumbs already on an event.
- `beforeSendSpan` strips URLs from streamed span names and URL attributes,
  and drops query and fragment attributes. This is the hook SDK 11 calls under
  its default streaming trace lifecycle. `beforeSendTransaction` does the same
  for transactions under the static lifecycle. `scrubSpan` and
  `scrubTransaction` are exported too.
- Session replay is never installed.
- Tracing is off. Passing `tracesSampleRate` (from 0 to 1) adds the browser
  tracing integration at that rate.
