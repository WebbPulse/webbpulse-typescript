# @webbpulse/app-shell

The shell every WebbPulse Vite application wraps its routes in: recovery from a
code chunk a deploy has replaced, lazy routes that can be loaded ahead of use,
a headless error boundary whose fallback each application draws, the
document metadata each page sets, and relative and absolute timestamps. React is a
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

## Route errors

`@webbpulse/app-shell/react-router` wraps the boundary for applications on
`react-router-dom` 7, an optional peer dependency that only this entry imports.

```tsx
import {
  RouteErrorBoundary,
  RouteErrorElement,
} from '@webbpulse/app-shell/react-router';

const copy = {
  notFound: { title: 'No such page', body: '…', action: 'Retry' },
};

createBrowserRouter([
  {
    element: (
      <RouteErrorBoundary copy={copy}>
        <Outlet />
      </RouteErrorBoundary>
    ),
    errorElement: <RouteErrorElement copy={copy} onError={report} />,
    children: routes,
  },
]);
```

`RouteErrorBoundary` keys `ErrorBoundary` to the pathname, so navigating away
recovers; pass `resetKey` to key it to something else. `RouteErrorElement`
is a data router's `errorElement`: it reads `useRouteError()`, tells a 404 response (`not-found`) from any other response
(`response`), a failed chunk (`chunk`) and anything else (`error`), and joins
one chunk reload. Retrying reloads for a chunk and revalidates otherwise.

The default `RouteErrorFallback` never shows the thrown error's text: it
draws its heading, sentence and button label from `copy`, merged over
`DEFAULT_ROUTE_ERROR_COPY`, with optional `classNames`. Pass `fallback` to
draw your own; it gets `{ error, kind, status, reloading, retry }`. Pass
`reloadingFallback`, an element or a function returning one, to draw the
screen shown while a chunk reload is on its way; when chunk recovery declines
to reload, `fallback` shows instead. With both passed, nothing this package
draws or says reaches the page. `summarizeRouteError(error)` gives the same
summary anywhere else.

A product that always passes its own fallbacks can leave the default
`RouteErrorFallback` and `DEFAULT_ROUTE_ERROR_COPY` out of its bundle with
`LeanRouteErrorBoundary` from `@webbpulse/app-shell/react-router/lean`. It
takes the same props as `RouteErrorBoundary` except `copy` and `classNames`,
and `fallback` is required. That entry also exports `summarizeRouteError` and
the fallback prop types. `RouteErrorBoundary` is built on it, so the two
behave the same.

```tsx
import { LeanRouteErrorBoundary } from '@webbpulse/app-shell/react-router/lean';

<LeanRouteErrorBoundary
  fallback={({ error, retry }) => (
    <RouteErrorState error={error} retry={retry} />
  )}
  reloadingFallback={<BootSplash />}
>
  <Outlet />
</LeanRouteErrorBoundary>;
```

```tsx
<RouteErrorBoundary
  fallback={({ error, retry }) => (
    <RouteErrorState error={error} retry={retry} />
  )}
  reloadingFallback={<BootSplash />}
>
  <Outlet />
</RouteErrorBoundary>
```

## Theme

`@webbpulse/app-shell/theme` holds one persisted `system`, `light` or `dark`
preference, built on `useSyncExternalStore`. Tokens and colours stay with each
application.

```ts
import {
  createThemeStore,
  themeBootScript,
  useTheme,
} from '@webbpulse/app-shell/theme';

const themeOptions = {
  storageKey: 'standupless-theme',
  defaultPreference: 'dark',
  themeColor: { light: '#ffffff', dark: '#141518' },
  modes: ['dark', 'light', 'system'],
} as const;

export const themeStore = createThemeStore(themeOptions);

function ThemeToggle() {
  const { preference, resolved, toggle } = useTheme(themeStore);
  return <button onClick={toggle}>{preference}</button>;
}
```

`createThemeStore(options)` takes:

- `storageKey`: the localStorage key. Keep each product's existing key so saved
  choices survive the move.
- `defaultPreference`: what a browser with nothing stored gets.
- `themeColor`: the `<meta name="theme-color">` content for each resolved
  theme; left alone when omitted.
- `modes`: the preferences `toggle` steps through, in order, default
  `['light', 'dark']`. From a preference not in the list, such as a `system`
  default, `toggle` moves to the opposite of what is showing.
- `attribute`: the attribute written on `<html>`, default `data-theme`.
- `serverResolved`: what `system` resolves to where there is no `window`,
  default `light`.

The store writes the resolved theme, never `system`, to the attribute, so a
stylesheet needs only light and dark rules. A `system` preference follows
`prefers-color-scheme` as it changes, other tabs follow a change through the
`storage` event, and a storage that refuses the write keeps the choice in
memory for this page. `apply()` paints the current snapshot, for the first
render.

`useTheme(store)` returns `{ preference, resolved, setPreference, toggle }`. A
server and a hydrating render read `getServerSnapshot()`, which is the default
preference resolved with `serverResolved`, so prerendered markup matches.

`themeBootScript(options)` returns an inline script body for `<head>` that
paints the stored theme before the bundle loads, with the same rules as the
store built from the same options. Its values are escaped for an inline
`<script>`.

## Legal pages

`@webbpulse/app-shell/legal` is the frame terms, privacy and refund pages render
in. The product keeps its text, its layout and its class names; the frame owns
the structure, so every product's pages have one `<h1>`, an effective date in a
`<time>` element, sections a link can jump to, and a contact link.

```tsx
import {
  ContactLink,
  LegalList,
  LegalPage,
  LegalSection,
} from '@webbpulse/app-shell/legal';

export function Privacy() {
  return (
    <LegalPage
      title="Privacy Policy"
      effectiveDate="October 14, 2026"
      effectiveDateTime="2026-10-14"
      contactEmail="tyler@webbpulse.com"
      summary="What we collect, why, and how to get it deleted."
      classNames={{ title: 'text-3xl font-semibold', body: 'space-y-8' }}
      shell={(article) => <PublicShell>{article}</PublicShell>}
    >
      <LegalSection heading="1. What we collect" bodyClassName="space-y-3">
        <LegalList className="list-disc pl-5">
          <li>Your email address.</li>
        </LegalList>
        <p>
          Questions go to <ContactLink className="underline" />.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
```

- `LegalPage` takes `title`, a string or any React node drawn inside the
  `<h1>` (so part of the heading can be styled, such as an accent word),
  `effectiveDate` (shown as written), an optional
  `effectiveDateTime` for the `<time>` element, `effectiveDateLabel` (default
  `Effective`), `contactEmail`, an optional `summary` and `kicker`, a
  `classNames` object for each part, and `shell`, which wraps the finished
  `<article>` in the product's own layout.
- `LegalSection` anchors itself on `legalSectionId(heading)`, such as
  `1-what-we-collect`, or an explicit `id`, and takes a `marker` drawn before
  the heading for clause numbers. The marker is a sibling of the `<h2>`, not
  a wrapper, so a two-column layout places both with grid classes through
  `classNames`.
- `ContactLink` links to the enclosing page's `contactEmail`, or an `email`
  prop.
- `LegalAcceptance` is the shape of a record that someone accepted a version
  of a document: `documentId`, `version` and `acceptedAt`. Storing it is the
  product's job.

Document titles and meta tags come from `@webbpulse/app-shell/meta`, below.
The frame reads no browser globals, so it prerenders.

### Legal footer

```tsx
import { LegalFooter } from '@webbpulse/app-shell/legal';

<LegalFooter
  links={[
    { href: '/terms', label: 'Terms of Service' },
    { href: '/privacy', label: 'Privacy Policy' },
  ]}
  renderLink={(link, className) => (
    <Link to={link.href} className={className}>
      {link.label}
    </Link>
  )}
>
  <span>WebbPulse Terraform</span>
</LegalFooter>;
```

`LegalFooter` renders a `<footer>` with its children, then the links in a
`<nav>` labelled `Legal` (or `navLabel`). Links are plain anchors unless
`renderLink` draws them, so the entry needs no router.

## Document metadata

`@webbpulse/app-shell/meta` writes a page's title, description, Open Graph and
Twitter tags, canonical link and robots tag, from one config per site.

```ts
import { useLocation } from 'react-router-dom';
import { createDocumentMeta } from '@webbpulse/app-shell/meta';

function usePathname(): string {
  return useLocation().pathname;
}

export const { useDocumentMeta, DocumentMetaSink, canonicalUrl } =
  createDocumentMeta({
    name: 'Tyler Webb',
    origin: 'https://portfolio.webbpulse.com',
    defaultDescription: 'Tyler Webb, software engineer.',
    titleTemplate: (title) =>
      title ? `${title} | Tyler Webb` : 'Tyler Webb | Software Engineer',
    usePathname,
  });

function Pricing() {
  useDocumentMeta({ title: 'Pricing', description: 'Plans and prices.' });
  return <main>…</main>;
}
```

`createDocumentMeta(site)` takes:

- `name`: suffixed to page titles and written to `og:site_name`.
- `origin`: what canonical links and `og:url` point at.
- `defaultDescription`: for a page that sets none, or an empty one.
- `titleTemplate`: builds the document title from the page title, or from
  nothing. The default is `Page | Site`, the title unchanged when it already
  names the site, and the site name alone without a page title.
- `usePathname`: called like a hook on every render, for pages that set no
  `canonicalPath`. Without it such pages get no canonical link.
- `restoreOnUnmount`: put back the title and tags a page replaced when it
  unmounts, for applications where some routes set no metadata, such as
  marketing pages in front of an app. Default false: every route sets its own.

`useDocumentMeta({ title, description, canonicalPath, noindex })` upserts the
tags after render, so the head never holds two of one tag. `canonicalPath` is a
path or an absolute `http(s)` URL; a path loses trailing slashes, except the
root. `noindex` writes `<meta name="robots" content="noindex">` and removes the
canonical link; a later indexable page removes the robots tag again.

`DocumentMetaSink` is a context the hook reports to during render, with the
resolved `PageMeta` (`title`, `description`, `canonicalUrl`, `noindex`). A
prerender wraps each route in a provider and writes what it collects into the
HTML head, since effects never run there. `canonicalUrl(path)`,
`documentTitle(title)` and `resolveMeta(meta, path)` give the same values
outside React.

## Time

`@webbpulse/app-shell/time` formats timestamps with `Intl.RelativeTimeFormat`
and `Intl.DateTimeFormat`, and keeps relative ones current on a shared clock.
Every formatter takes an ISO string, epoch milliseconds or a `Date`, and
returns input that does not parse as it was given.

```tsx
import {
  RelativeTime,
  formatDateTime,
  formatRelative,
  useNow,
} from '@webbpulse/app-shell/time';

formatRelative(run.createdAt, { style: 'narrow' }); // "5m ago"
formatDateTime(run.createdAt); // "Mar 5, 2026, 12:00 PM"

<RelativeTime value={issue.updatedAt} className="text-xs" />;
```

`formatRelative(value, options?)` reads `now` under `justNowSeconds` (default 60) either way, then whole minutes, hours and days, and an absolute date from
`absoluteAfterDays` (default 7). Future timestamps read `in 5 minutes`. Options:

- `now`: epoch milliseconds or a `Date`, for tests and a shared clock.
- `locale` and `timeZone`: default to the runtime's.
- `style`: `long` (default), `short` or `narrow`; `numeric`: `auto` (default,
  allows `yesterday`) or `always`.
- `rounding`: `floor` (default) or `round`; `smallestUnit`: `minute` (default)
  or `second`.
- `absoluteFormat`: `Intl.DateTimeFormat` options for old dates. The default is
  the short month and day, with the year only when it is not the current one.

`relativeDistance(value, options?)` applies the same thresholds without any
wording and returns `invalid`, `now`, a signed `{ value, unit }` (negative in
the past) or `{ kind: 'absolute', date }`, for a product that keeps its own
copy.

`formatDateTime(value, options?)` takes `locale` and any `Intl.DateTimeFormat`
options. Without one that picks fields, it shows a medium date and a short
time.

`useNow(intervalMs, { enabled }?)` returns the time and re-renders every
`intervalMs`. Callers with the same interval share one timer, which runs only
while something reads it, and a tab shown again catches up at once.

`RelativeTime` renders a `<time>` element with the relative wording, the ISO
`dateTime` and the full date as its `title`. It takes `value`, `relative`
(`formatRelative` options; a fixed `now` stops the clock), `dateTime`
(`formatDateTime` options), `intervalMs` (default 30 seconds) and `className`.
