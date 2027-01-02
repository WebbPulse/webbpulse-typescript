# @webbpulse/api-client

## 0.39.0

### Minor Changes

- e6fb98c: **Breaking:** every access token must be a JWT with a non-empty string `sub`. A sign-in or page load answered with a token that names no account is refused: the client is signed out with the new reason `account-unknown`. Before upgrading, confirm that your backend's tokens carry `sub`, and replace made-up tokens such as `'token'` in tests with the new `stubAccessToken()` from `@webbpulse/auth/testing`.
  
  Keep an auth client tied to one account. A refresh that answers with a different account's token ends the session with the new reason `account-changed` in every tab tied to the earlier account, and the token is not used. `AuthClient.getAccountId()` names the account. An API client given that auth client rejects a request with `AccountChangedError` instead of sending, retrying or replaying it after the account it was sent under has changed, and no longer calls `onUnauthorized` for it. A step-up answered after its session ended is dropped. Applications should clear their data and reload when `onSessionEnded` reports `account-changed`. Take both packages together.
- bee2484: Add `beginQueryCacheSession` and `createQueryCacheSessionStore`, which tie the saved query cache to one sign-in. Only an explicit begin, given that sign-in's own id, makes a session current and deletes the namespaces it does not keep. The store reads, writes and deletes only while its session is current, checked in the same transaction. Existing stores work as before.

## 0.38.1

### Patch Changes

- ce47a41: Start a polled list again from page one when a tick shares no row with the rows
  held, so rows that arrived in between are read instead of skipped.

## 0.38.0

### Minor Changes

- 8d3b03f: `useInfiniteList` keeps its `total` and `totalIsLowerBound` when it mounts from the shared cache: page one's count is now stored in the `PagedListSnapshot` beside the rows. `CursorPage` takes the same two optional fields, so `prefetchPagedList` can warm them. `retry` now repeats a failed background re-read of a cached list, with its rows kept on screen, instead of doing nothing on a complete list.

## 0.37.0

### Minor Changes

- 0e31b8d: `useInfiniteList` keeps reading while its sentinel stays in view when `fetchPage` resolves at once, such as with empty pages that still carry a cursor, instead of stopping after a page or two. `useListEndTrigger` takes an optional `pageCount` for the same case. `InfiniteListOptions` now declares `staleTimeMs`, `cacheTimeMs` and `auth`, with the meaning they have for `usePagedList`.

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.36.2

### Patch Changes

- aeeee3d: A polled `usePagedList` or `useAllPages` mounted again on stale rows, such as after an unmount cut short or failed the reload an invalidation started, now reads page one at once instead of waiting a full `refetchInterval`.

## 0.36.1

### Patch Changes

- 6d7a91f: A polled `usePagedList` or `useAllPages` mounted again on a key invalidated while it was unmounted now reads page one at once instead of waiting a full `refetchInterval` to show the new rows.

## 0.36.0

### Minor Changes

- 5273132: Add `useListEndTrigger` to `@webbpulse/api-client/react`: an IntersectionObserver sentinel behind a callback ref that calls `onLoadMore` as a list's end comes into range, never while `loading` or without `hasMore`, and reports whether it is `attached`. Without IntersectionObserver it calls `onLoadMore` as soon as its ref is set, under the same `loading` and `hasMore` rules. `useInfiniteList` now uses it; the one change there is that, without IntersectionObserver, it now reads the next page once the sentinel is set instead of never. Add the `@webbpulse/api-client/testing` entry with `waitForListEndTrigger` and `attachedListEndTriggerCount`, so product tests wait for the observer before firing it.

## 0.35.0

### Minor Changes

- 4d572e9: A `usePagedList` or `useAllPages` refetch tick now drops rows it can tell were deleted: a held row page one no longer lists, within the span page one covers. A new `order: 'oldest-first'` option makes each tick re-read the last page read, replacing rows in place, dropping deleted ones and appending new rows at the bottom, with `hasMore` turning true once that page fills. A drain keeps its last complete rows on screen while it reads a page the tail grew. Adds the `PagedListOrder` type, and `PagedListSnapshot` gains an optional `tailCursor`.
- 1819f3d: `usePagedList` and `useAllPages` keep their rows in the shared polled query cache under `queryKey`, so a list mounted again draws the pages it held at once and re-reads them in the background once they are older than the new `staleTimeMs` option. Adds `cacheTimeMs` and `auth` options, `prefetchPagedList` to warm page one, the `PagedListSnapshot` and `PrefetchPagedListOptions` types, and the cache primitives `isPolledQueryStale` and `retainPolledQuery`.
- 99582e8: Adds `readAllPages({ reason, fetchPage, signal?, maxPages?, getKey? })` to the core entry: a framework-free full drain for exports and other reads that run outside a hook, sharing the loop `useAllPages` uses and the closed `FullFetchReason` set. It stops at a repeated cursor, aborts on `signal`, and rejects with the new `PageLimitError`, carrying what was read, when pages are left past `maxPages`. The core entry also exports `CursorPage`, `PageFetcher`, `PageFetchContext` and `FullFetchReason`.

## 0.34.0

### Minor Changes

- 4b97642: Adds infinite scrolling and an "N+" count. `parsePagedResponse` and `pagedResponseParser` validate the WebbPulse paged body (`items`, `next_cursor`, `total`, `total_is_lower_bound`, the last two optional). `useInfiniteList`, from `/react`, builds on `usePagedList`: it reads the next page when a sentinel's callback ref comes into view or a virtualiser's `onRangeChange` nears the end, keeps one request in flight, aborts on unmount or key change, stops on an error until `retry()`, and keeps page one's `total` when later pages report null. `formatCount` and the unstyled `<Count>` show `N+` for a lower bound, `N` for an exact total, and the loaded count, with a "+" while more pages remain, when there is no total.

## 0.33.0

### Minor Changes

- 738a928: `useLoadState`, from `@webbpulse/api-client/react`, turns a query's state into a discriminated union of `idle-pending`, `loading`, `error`, `empty` and `ready`, with `data` narrowed in the `ready` branch. A pending load reads `idle-pending` for the first `delayMs` (default `DEFAULT_LOAD_STATE_DELAY_MS`, 150 ms) and `loading` after it, so fast loads never flash. Placeholder data counts as loading. It accepts a TanStack Query result or the same flags by hand, a `usePolledQuery` result, or a `usePagedList` or `useAllPages` result, and renders nothing itself.

## 0.32.0

### Minor Changes

- cd73538: `useAllPages` takes the same optional `refetchInterval` and `getKey` as `usePagedList`, with `getKey` required whenever the interval is set. A tick re-reads page one only, merges it in by `getKey` and pauses while the document is hidden; the later pages already drained are not read again. `AllPagesOptions` is now a type alias over `PagedListBaseOptions`, the new `AllPagesReasonOptions` and the polling-or-static union.

## 0.31.0

### Minor Changes

- 0dbb1e9: `usePagedList` takes an optional `refetchInterval`, in milliseconds, with a `getKey` the options type requires alongside it. Each tick re-reads page one only through `usePolledQuery`, puts rows with a new key on top and replaces rows already held in place, and keeps later pages, the cursor and `hasMore`. Ticks pause while the document is hidden, abort on unmount or a key change, and a failed tick leaves the list as it was. The shared options are now `PagedListBaseOptions`, which `AllPagesOptions` extends.

## 0.30.0

### Minor Changes

- fbd1d17: `@webbpulse/api-client/react` adds `usePagedList`, a cursor paged list that draws page one as soon as it resolves and reads each later page only when `fetchNext` is called, and `useAllPages`, the one shared way to drain every page. `useAllPages` requires a `reason` from the closed `FullFetchReason` union (`export`, `bulk-edit`, `client-side-aggregate`, `completeness-critical`), so a full fetch is an explicit, reviewable opt-in. Both reload from page one when their `queryKey` changes or is invalidated. New types: `CursorPage`, `PageFetcher`, `PageFetchContext`, `PagedListOptions`, `PagedListResult`, `AllPagesOptions`, `AllPagesResult` and `FullFetchReason`.

## 0.29.0

### Minor Changes

- 20b6afd: `usePolledQuery` keeps a typed fetcher's result type when no `parse` is given, so a fetcher that already returns validated data, such as a client call with its own `parse`, no longer has to be parsed a second time to type `data`. On that form `initialData` and `placeholderData` take the fetcher's type, exported as `TypedPolledQueryOptions<T>`. An untyped fetcher still leaves `data` as `unknown`, and the `parse` form is unchanged.
  
  Migration: a caller that passed a typed fetcher without `parse` and narrowed the `unknown` `data` now gets the fetcher's type, so the narrowing can go. A raw `initialData` or `placeholderData` of another type than the fetcher's is now a type error: pass `parse`, or give the seed the fetcher's type.

## 0.28.0

### Minor Changes

- 855e007: `usePolledQuery` refetches on focus, visibility, reconnect and the first activity after idle only when the key's data is older than `staleTimeMs` (default `intervalMs`, 30 seconds at the default interval), was invalidated, or the last attempt failed. `refetchOnFocus`, `refetchOnVisible` and the new `refetchOnReconnect` take `'always'` to read on every trigger as before. Several queries on one key now share a single follow-up read after an invalidation during a read.
- 9144512: `shareReads` now merges GETs in flight for the same URL, credentials mode and headers even when they carry different `If-None-Match` or `If-Modified-Since` values, so polled queries under different keys reading one URL send one request. A 200 answers every caller; a 304 answers only callers that sent the same validators, and the rest read again together. Different bearer tokens still never share.
- a21b7cd: Add `setPolledQueryData(key, dataOrUpdater, { updatedAt?, cacheTimeMs? })` and `getPolledQueryData(key, parse?)` to `@webbpulse/api-client/react`, so a list response can seed detail entries and a mutation's answer can be written without a refetch. `usePolledQuery` takes `initialData` (with `initialDataUpdatedAt`), which counts as fresh by `staleTimeMs`, and `placeholderData`, which is shown but never cached and is reported by the new `isPlaceholderData` result field.

## 0.27.1

### Patch Changes

- 86aa9f2: Trim trailing slashes from the base URL in linear time. A base URL with a long run of slashes no longer makes `ApiClient` or `joinUrl` slow.

## 0.27.0

### Minor Changes

- 8d690a8: Validate responses at the boundary instead of asserting their type.
  
  `@webbpulse/api-client`: `request`, the verb helpers, the envelope client and `usePolledQuery` take an optional `parse`, a function `(value: unknown) => T` or any object with a `parse` method, so a zod or valibot schema fits without a dependency. With a parser the result is typed by it and a rejected value throws `ApiResponseValidationError` (url, method, status, requestId, the parser's error as `cause`, and a message with no response body). Without one the result is `unknown`. Adds `nullableParser`, `parseResponse` and `isResponseValidationError`.
  
  `@webbpulse/auth`: `createAuthClient<User>` and `createIdentityClientSingleton<User>` need `parseUser` or `loadUser`; the untyped forms keep working with the user as `unknown`. `createAuthContext<User>()` and `createSessionContext<User, Credentials>()` return typed providers and hooks; the package-level hooks are untyped and take no type argument. `SessionManager` requires `parseUser`. Injected timers use `TimerHandle`, `ReturnType<typeof setTimeout>`.
  
  Migration:
  
  - `client.get<T>(path)` becomes `client.get(path, { parse: TSchema })`, or drop the type argument and narrow the `unknown`. The same goes for `post`, `put`, `patch`, `delete`, `request`, the envelope client and `usePolledQuery(fetcher, { parse })`.
  - `createIdentityClientSingleton<User>({ apiBaseUrl })` becomes `createIdentityClientSingleton({ apiBaseUrl, parseUser: UserSchema })`.
  - `createAuthClient<User>({ ... })` adds `parseUser: UserSchema`. A client with `loadUser` and no `parseUser` now ignores the user embedded in a token response and calls `loadUser` instead.
  - `useAuth<User>()`, `useAuthClient<User>()`, `useAuthState<User>()` and `useSignInFlow<User>()` become the hooks from `const auth = createAuthContext<User>()`, rendered under `auth.AuthProvider`.
  - `new SessionManager<User>({ ... })` adds `parseUser`; pass `(value) => value` to keep the user untyped.
  - An injected `setTimeoutImpl` returns a real `setTimeout` handle.

## 0.26.2

### Patch Changes

- e0d73d4: Narrow the remaining type assertions behind type guards and typed response bodies, and drop the line-scoped lint disables that covered them. Behaviour is unchanged for valid input. The classify\*Error helpers lose their unused second type parameter.

## 0.26.1

### Patch Changes

- 1b7b097: Replace type assertions with narrowing and complete the TSDoc on every function, to pass the stricter `@webbpulse/eslint-config` rules. There is no behaviour change.

## 0.26.0

### Minor Changes

- 510a5da: Add `errorMessage(error, fallback, options?)` (PLAT-214): turns anything a request rejected with into a renderable sentence. An `ApiError` with a structured body yields the envelope message, a FastAPI `detail` string or a 422's joined validation messages; `options.overrides` replaces the wording per `error_code`; a network failure, timeout, plain `Error`, raw text body or non error yields the caller's fallback, so runtime text never reaches the page. Also exports the `ErrorMessageOptions` and `ErrorMessageOverride` types.

## 0.25.0

### Minor Changes

- 93193f0: `onUnauthorized` now fires at most once per request, with the final outcome (PLAT-320). A 401 or `GatewayDenialError` that the refresh and replay recover from is no longer reported, so a handler that checks `isGatewayDenial(error)` no longer sends the page to the gate's sign-in on an ordinary expired token. A refusal that survives the replay is reported once with the replay's error; the original error is reported once when no replay happens (no `auth`, `refresh()` returned null, `skipAuthRetry`, or an aborted call). This changes plain 401s too: a recovered 401 used to call `onUnauthorized`, and a 401 that survived the replay used to call it twice.

## 0.24.0

### Minor Changes

- bfa4152: Fold read sharing, rate limit waits and API Gateway denial mapping into `createApiClient` (PLAT-163), all inside its one retry loop. `shareReads: { freshMs }` coalesces identical in-flight GETs, reuses a successful answer for `freshMs` and empties on any write, with `clearSharedReads()` for tests and sign out. `rateLimit: { maxWaitMs, retries, pauseAll?, replayUnsafe?, passThroughCodes?, baseWaitMs? }` waits out a 429 using `Retry-After`, `RateLimit-Reset`, `X-RateLimit-Reset` or the `RateLimit` field's `t=`, passing `TOO_MANY_ATTEMPTS` lockouts straight through. `treatGatewayDenialAsUnauthorized` turns an authorizer's bare `{"message":"Forbidden"}` 403 on a bearer request into a `GatewayDenialError` with status 401, so the refresh and replay run. All three are off by default; with `rateLimit` unset a 429 is handled exactly as before. `retryAfterMaxMs` is deprecated in favour of `rateLimit`.

## 0.23.0

### Minor Changes

- 9134433: Probe before marking offline (PLAT-100). The shared reachability signal now probes the API on a network failure, backing off from 1s doubling to 30s, and reads offline only after a 15s grace period or at once when `navigator.onLine` is false. Focus, visibility and the browser `online` event re-probe. New `configureReachability({ graceMs, probeBaseMs, probeMaxMs, probe })`, `probeReachabilityNow`, `subscribeToNetworkRecovery` and the client option `probePath` (default `'/'`, null for none). `{ graceMs: 0, probe: false }` restores the old behaviour. The auth client retries a refresh that failed at the network layer on its own with backoff (`refreshRetryBaseMs`, default 1000, and `refreshRetryMaxMs`, default 30000), and at once when the network answers again, stopping on success, sign-out, dispose or a non-network failure.

## 0.22.0

### Minor Changes

- eb7ff23: Query persistence fills the gaps Standupless hit adopting it (PLAT-93). `persistPolledQueryCache` takes `exclude`, key prefixes read like `prefixes`, so a key under a persisted prefix can be kept out; an excluded key is never written and its stored record is dropped on load. `clearAllPersistedPolledQueries(store?)` stops the running persister and deletes every namespace, for sign out, and `listPersistedNamespaces(store?)` lists them; both never reject. `QueryCacheStore` gains optional `listNamespaces()` and `clearAll()`, which the IndexedDB and memory stores implement. Every mounted `usePolledQuery` now refetches as soon as the online signal flips back to online, instead of waiting for its next poll or error backoff.

## 0.21.0

### Minor Changes

- bd5e643: The shared `usePolledQuery` cache can persist to IndexedDB (PLAT-91). `persistPolledQueryCache({ namespace, prefixes })` from `@webbpulse/api-client/react` is opt in: it hydrates the cache from the namespace's stored records before the first fetch, so a reload paints the last read and revalidates it with the stored ETag, then writes each settled read on a listed key prefix with a debounced write and a flush on `pagehide`. Records carry a schema `version` and are dropped past `maxAgeMs`, beyond `maxEntries` or over `maxEntryBytes`. `clear()` and `clearPersistedPolledQueries(namespace)` wipe a namespace on sign out. It does nothing during server rendering or without IndexedDB, and any storage failure falls back to memory without throwing. A new online signal combines `navigator.onLine` with network failures the client reports: `useOnline()` in the React entry, and `isOnline`, `subscribeToOnline`, `reportNetworkFailure` and `reportNetworkSuccess` from the root. The root also exports `createIndexedDbQueryStore`, `createMemoryQueryCacheStore` and `QUERY_CACHE_DATABASE_NAME`.

## 0.20.1

### Patch Changes

- 893ddd9: Documents the test setup the module scoped `usePolledQuery` cache needs: call `clearPolledQueryCache()` in `afterEach`, after Testing Library's `cleanup()`, so cached reads do not leak between tests. The README gains a Testing section with a vitest setup snippet and the `clearPolledQueryCache` docstring mentions the test use. No code changes. Fixes PLAT-77.

## 0.20.0

### Minor Changes

- cd02cad: `usePolledQuery` no longer drops an `invalidateQueries(key)` that lands while a read for the key is in flight. That read was sent before the write, so once it settles the query reads once more and the follow-up's answer wins; any number of invalidations during one read queue a single follow-up, shared across mounts on the key. Each shared read now carries a sequence number, and a read that settles after a later one has landed writes nothing and keeps the newer data. The public API is unchanged. Fixes PLAT-69.

## 0.19.0

### Minor Changes

- 24b06e3: `usePolledQuery` keyed queries now share a module scoped stale-while-revalidate cache holding data, ETag and read time per key. A mount or key change on a cached key paints at once and revalidates once stale, mounts on one key share one read and one poll, and the held ETag makes a remount revalidate with a 304. New exports `clearPolledQueryCache`, `prefetchPolledQuery`, `PrefetchPolledQueryOptions` and `DEFAULT_CACHE_TIME_MS`, and a `cacheTimeMs` option for eviction once no query holds an entry (default 5 minutes). Refs PLAT-62.

## 0.18.0

### Minor Changes

- 070475e: Hoists frontend helpers the products each carried a copy of. `@webbpulse/auth` adds `safeReturnPath` and `isSafeReturnPath`, which accept only a root relative path and refuse `//host`, backslashes, control characters, schemes and percent-encoded variants of them, and `identityReturnUrl`, which accepts an absolute URL back to one exact identity route on the identity origin. `@webbpulse/api-client` adds `getErrorCode(error: unknown)`, the envelope `error_code` or `undefined`. `@webbpulse/config` adds the `loadAppConfig` options `apiBaseUrlAliases`, further variable names read when `VITE_API_BASE_URL` is blank, and `assumeHttps`, which gives a bare host an `https://` scheme. All additive; existing calls behave as before.

## 0.17.1

### Patch Changes

- 89a95a2: `usePolledQuery` derives `isLoading` from whether the query is enabled and a fetch for the current key has settled. A query enabled after its first render now reads loading until its first data or error arrives instead of reporting false with no data, and a query disabled before its first fetch settled no longer stays loading. Background and hidden-tab polls still never raise it.

## 0.17.0

### Minor Changes

- 59d361a: Idle backoff and ETag polling for `usePolledQuery`. Once the page has seen no pointer, key, wheel, touch or focus activity for `idleAfterMs` (default 2 minutes), each poll stretches the interval by `idleBackoffMultiplier` (default 2) up to `maxIdleIntervalMs` (default 5 minutes), and the first activity afterwards refetches once and returns to `intervalMs`; `idleAfterMs: 0` turns it off. `hiddenIntervalMs` keeps a hidden tab polling at a slow pace instead of pausing (default 0, which pauses). The fetcher context now carries `etag` and `headers` (`If-None-Match` once a validator is held); a fetcher resolving to `polledResponse(response)` has its ETag remembered per query key, and a 304 keeps the held `data` with its identity and writes no data or error state. The client resolves a 304 instead of throwing when the request sent `If-None-Match` or `If-Modified-Since`. Adds `PolledResponse`, `PolledQueryNotModifiedError`, `ConditionalResponse`, `IF_NONE_MATCH_HEADER`, the idle defaults as constants, and the shared activity tracker `subscribeToActivity` and `idleForMs`. Existing callers keep working unchanged, but pick up idle backoff at the defaults.

## 0.16.0

### Minor Changes

- 287618c: Step-up gate. `@webbpulse/api-client` classifies a 401 carrying `STEP_UP_REQUIRED` (or `WWW-Authenticate: Bearer error="insufficient_user_authentication"`) as a `StepUpRequiredError` with `maxAge`, which skips the refresh and replay and does not call `onUnauthorized`; adds `isStepUpRequired`, `apiErrorFromResponse` and `STEP_UP_REQUIRED_ERROR_CODE`, the `skipUnauthorizedHandling` request option, which reads a 401 as a refusal with no refresh, replay or `onUnauthorized`, and `reset()` on `useMutationWithRefetch`. `@webbpulse/auth` sends every step-up with `skipUnauthorizedHandling`, so a wrong password or code never signs the person out, and adds `stepUp({ password })`, `authTime()` and `isRecentlyAuthenticated(maxAgeSeconds)` (also on `useAuth`), `StepUpCancelledError` and `classifyPasswordStepUpError`, and the headless `useStepUp` hook in `@webbpulse/auth/react` with `withStepUp`, `submit`, `cancel`, `open`, `maxAge`, `pending` and `error`.

## 0.15.0

### Minor Changes

- 50006ac: `usePolledQuery` can no longer stall for good. Each attempt now runs under a
  deadline covering the whole of it, the `waitForToken` wait and the fetcher
  including any token refresh and the body read, set by the new
  `attemptTimeoutMs` option (default `DEFAULT_ATTEMPT_TIMEOUT_MS`, 30 seconds, 0
  disables it). An attempt that outlives it is aborted through its signal, rejects
  with the new `PolledQueryTimeoutError`, counts as a failure for backoff, and the
  next poll starts a new attempt; an in-flight attempt past its deadline is never
  handed to a later `refetch`, focus or visibility trigger, which also covers a
  background tab whose timers were throttled. `DEFAULT_MAX_BACKOFF_MS` drops from
  five minutes to 15 seconds, and the backoff never falls below `intervalMs`. A
  new watchdog restarts polling when no attempt has started or settled within
  `stallTimeoutMs` (default `max(intervalMs, maxBackoffMs)` plus the attempt
  deadline, 0 disables it); it only fires while the document is visible, checks
  again the moment it returns to visible, and is torn down on unmount. Callers
  that wrapped their fetcher in their own deadline and watchdog can drop that
  workaround.

## 0.14.0

### Minor Changes

- 2950ea3: `usePolledQuery` now treats `queryKey` as the identity of the query rather than
  only its invalidation channel, so a caller whose key changes because its filters
  or page cursor changed re-reads instead of showing the previous key's data
  forever. A key change resets the timer and any backoff, fetches immediately,
  moves the refetch subscription to the new key, and drops a response still in
  flight for the old key; `data` clears and `isLoading` reads true until the new
  result lands, because the old rows answer a different question. `QueryKey` now
  accepts an array of primitives alongside a string and keys compare by a stable
  serialisation, so an array assembled inline on every render restarts nothing.
  Adopters that remounted a list on a React `key` to force a re-read can drop that
  workaround, and a caller whose key never changes is unaffected.

## 0.13.0

### Minor Changes

- 0483774: Added `usePolledQuery` and `useMutationWithRefetch` in the new
  `@webbpulse/api-client/react` entry point. `usePolledQuery` polls a fetcher on
  an interval with refetch on window focus and on return to visibility, pausing
  while the document is hidden, exponential backoff with jitter up to a cap that
  resets on success, an `enabled` flag, manual `refetch`, `isStale` and
  `lastUpdatedAt`, request de-duplication and abort of the in-flight request on
  unmount. It honours `waitForToken` so a query mounted during boot waits for the
  first refresh instead of going out anonymous. `useMutationWithRefetch`, with the
  `invalidateQueries` and `subscribeToRefetch` bus now exported from the root
  entry, lets a write trigger the polled queries reading the same key to refetch
  immediately. React remains an optional peer dependency and the root entry stays
  framework free.

## 0.12.1

- Lockstep version bump. No change to this package.

## 0.12.0

### Minor Changes

- Step the toolchain to TypeScript 6.0, the bridge release before 7. `base.json`
  now states `isolatedModules` explicitly, declarations are emitted by `tsc`
  rather than tsup, and the `typescript-eslint` floor moves to 8.70.0. Emitted
  JavaScript is unchanged.

One line per released version. Packages version in lockstep, so a version that changed nothing here says so. Full detail is in the git history.

## 0.11.0

- Lockstep version bump. No change to this package.

## 0.10.7

- `AuthTokenProvider.waitForToken` is an optional method; when present the client awaits it for the token before each attempt, so requests made during boot wait for the first refresh.

## 0.10.6

- Lockstep version bump. No change to this package.

## 0.10.5

- Lockstep version bump. No change to this package.

## 0.10.4

- Lockstep version bump. No change to this package.

## 0.10.3

- Honour `Retry-After` on a retryable response, and expose `parseRetryAfter` and `retryAfterFromHeaders`.

## 0.10.2

- Lockstep version bump. No change to this package.

## 0.10.1

- Lockstep version bump. No change to this package.

## 0.10.0

- Lockstep version bump. No change to this package.

## 0.9.0

- Lockstep version bump. No change to this package.

## 0.8.0

- Lockstep version bump. No change to this package.

## 0.7.0

- Keep `Retry-After` on `ApiError`.

## 0.6.0

- Lockstep version bump. No change to this package.

## 0.5.0

- Lockstep version bump. No change to this package.

## 0.4.0

- Lockstep version bump. No change to this package.

## 0.3.0

- Read the WebbPulse error envelope as a first class shape: `getWebbPulseError`, `isWebbPulseErrorBody` and `WebbPulseErrorBody`.

## 0.2.0

- First release of the shared packages.
