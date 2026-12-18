---
'@webbpulse/app-shell': minor
---

`RouteErrorBoundary` and `RouteErrorElement` from `@webbpulse/app-shell/react-router` can now run unstyled and without the package's copy: the fallback is handed the thrown `error` beside `kind`, `status`, `reloading` and `retry`, and a new `reloadingFallback` prop, an element or a function returning one, draws the screen shown while a chunk reload is on its way. `RouteErrorBoundary` also takes an optional `resetKey` that overrides the pathname it resets on.
