---
'@webbpulse/app-shell': minor
---

Add `@webbpulse/app-shell/react-router` and `LegalFooter` (PLAT-484). `RouteErrorBoundary` keys the error boundary to the pathname, and `RouteErrorElement` is a data router `errorElement` that tells a 404 response from other responses, chunk failures and other errors, and joins one chunk reload. Neither shows the thrown error's text: `RouteErrorFallback` draws its words from a `copy` prop over `DEFAULT_ROUTE_ERROR_COPY`, and a custom `fallback` receives only `{ kind, status, reloading, retry }`. `react-router-dom` 7 is an optional peer dependency. `@webbpulse/app-shell/legal` gains `LegalFooter`, a footer whose labelled nav links the legal pages, with `renderLink` for router links.
