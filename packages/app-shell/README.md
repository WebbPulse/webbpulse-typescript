# @webbpulse/app-shell

The shell every WebbPulse Vite application wraps its routes in: recovery from a
code chunk a deploy has replaced, lazy routes that can be loaded ahead of use,
and a headless error boundary whose fallback each application draws. React is a
peer dependency. Everything is safe to import and render where there is no
`window`, such as a prerender.

## Why

Every deploy prunes the previous build's hashed files, and the CDN answers a
missing one with the SPA shell, so a tab opened before a deploy fails the first
lazy import it makes. Reloading picks up the new build. The reload happens at
most once per window, recorded in sessionStorage, so a chunk that keeps failing
shows an error instead of looping. A tab that cannot record the reload never
reloads.

## Chunk recovery

```ts
import { installChunkRecovery } from '@webbpulse/app-shell';

installChunkRecovery({ storageKey: 'standupless.chunkReloadAt' });
```

`installChunkRecovery(options?)` listens for Vite's `vite:preloadError` and
reloads once. The event is left uncancelled, so the failed import still rejects
as the chunk error it is. It returns a function that removes the listener.

`isChunkLoadError(error)` recognises a `ChunkLoadError` and the messages
Chromium, Firefox, Safari and Vite give for a failed dynamic import, stylesheet
preload or a chunk answered with HTML.

`reloadOnceForChunkError(options?)` reloads unless this tab already did within
the window, and returns whether it did. `joinChunkReload(options?)` does the
same, but also answers true when this page has already started a reload, which
on a weak connection can take seconds to replace the page.

Every function takes the same `ChunkReloadOptions`: `storageKey` (default
`webbpulse.chunkReloadAt`), `windowMs` (default 60 seconds), `reload` and `now`.

## Lazy routes

```tsx
import { lazyWithRecovery } from '@webbpulse/app-shell';

const Settings = lazyWithRecovery(() => import('./pages/Settings'));

<Link to="/settings" onMouseEnter={() => void Settings.preload()} />;
```

`lazyWithRecovery(load, options?)` suspends like `React.lazy`. A chunk error
while rendering joins or starts one reload and keeps suspending while the page
goes. Any other failure, or a chunk error inside the window, is thrown to the
nearest error boundary, and the next render makes a fresh attempt.

`preload()` loads the chunk without rendering it. Once it has resolved, the
component renders synchronously, so a prerendered route hydrates without
suspending. A failed preload rejects without reloading, and the next call tries
again.

## Error boundary

```tsx
import { ErrorBoundary } from '@webbpulse/app-shell';

<ErrorBoundary
  resetKey={location.pathname}
  onError={(error, info) => report(error, info.componentStack)}
  fallback={({ error, retry, isChunkError, reloading }) =>
    reloading ? <BootSplash /> : <RouteErrorState error={error} retry={retry} />
  }
>
  <Outlet />
</ErrorBoundary>;
```

`ErrorBoundary` renders `fallback` in place of children that threw. A chunk
error is handed to `recoverChunk` (default `joinChunkReload()`), and `reloading`
tells the fallback whether a reload is on its way. `retry` renders the children
again, or reloads the page when a chunk failed. Changing `resetKey` clears the
error, so navigating away from a broken page recovers. The boundary never
renders the error's message itself; what the user sees is the application's
choice.
