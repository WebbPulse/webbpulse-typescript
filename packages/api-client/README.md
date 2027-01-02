# @webbpulse/api-client

Framework free typed fetch client for the WebbPulse HTTP APIs.

The backends split into one Lambda per domain behind a single HTTP API that
routes by path prefix, so the browser sees one origin. This client models that:
one base URL, and `createDomainClient(prefix)` per domain.

```ts
import { createApiClient, ApiError } from '@webbpulse/api-client';

const client = createApiClient({ baseUrl: config.apiBaseUrl });
const buildLists = client.createDomainClient('/build-lists');

const { data, requestId } = await buildLists.get('/', {
  parse: BuildListsSchema,
});
```

## Validating responses

The client never asserts a response's type. Every request method takes an
optional `parse`, either a function `(value: unknown) => T` or any object with a
`parse` method, so a zod or valibot schema fits as is and the package depends on
neither:

```ts
const { data } = await client.get('/projects/', { parse: ProjectsSchema }); // Project[]
const { data } = await client.get('/projects/'); // unknown
```

- **With a parser** the result is typed by it. A value it rejects throws
  `ApiResponseValidationError`, which carries `url`, `method`, `status`,
  `requestId` and the parser's own error as `cause`. Its message never contains
  the response body. `isResponseValidationError(error)` narrows to it.
- **Without one** `data` is `unknown`, to be narrowed at the call site.
- **A 304 is not parsed**: its `data` is undefined and the held value stands.
- **`nullableParser(parser)`** passes `null` and `undefined` through as `null`,
  for an endpoint that answers 204 or `null` when nothing is there.
- **`parseResponse(parser, value, context)`** runs a parser outside a request
  with the same error.

The envelope client and `usePolledQuery` take the same `parse`. Migrating from
`get<T>(...)`: pass `{ parse: TSchema }` in place of the type argument, or drop
the type argument and narrow the `unknown`.

## Behaviour

- **Throws on a non 2xx.** `ApiError` carries `status`, the parsed `body`,
  `url`, `method` and the `requestId` the API echoed back.
- **Credentials included by default.** The staging access gate sets CloudFront
  signed cookies, and a request without credentials does not carry them.
- **Retry with full jitter backoff, for idempotent methods only.** GET, HEAD
  and OPTIONS retry on a network failure, a timeout, and on 408, 425, 429 and
  5xx. A POST never retries.
- **Timeout and abort.** A caller signal composes with the timeout, and every
  attempt clears its own timer and abort listener.
- **Request id passthrough.** Every request carries `x-request-id`, held
  constant across retries, and the response value comes back on `ApiResponse`.
- **Array query parameters repeat the key.** `ids=1&ids=2`, not `ids[]=1`.
- **Trailing slashes are preserved**, which the backend's
  `TrailingSlashMiddleware` depends on.

### Client options

`createApiClient` needs only `baseUrl`. The rest:

| Option                             | Default             | Meaning                                                                    |
| ---------------------------------- | ------------------- | -------------------------------------------------------------------------- |
| `headers`                          | none                | Headers merged into every request.                                         |
| `credentials`                      | `'include'`         | The `fetch` credentials mode.                                              |
| `timeoutMs`                        | `30000`             | Timeout in milliseconds. `0` disables it.                                  |
| `retries`                          | `2`                 | Attempts after the first, for idempotent methods.                          |
| `retryBaseDelayMs`                 | `250`               | Base backoff delay.                                                        |
| `auth`                             | none                | Token provider; turns on the 401 refresh and replay below.                 |
| `getAuthToken`                     | none                | Older synchronous token source. `auth` takes precedence.                   |
| `onTokenRefresh`                   | none                | Called with a token the API rotated in through a response header.          |
| `onUnauthorized`                   | none                | Called at most once per request, with the unauthorized error it throws.    |
| `shareReads`, `rateLimit`          | off                 | See [Read sharing](#read-sharing-rate-limits-and-gateway-denials).         |
| `treatGatewayDenialAsUnauthorized` | `false`             | See the same section.                                                      |
| `probePath`                        | `'/'`               | What the [online signal](#online-status) probes. `null` supplies no probe. |
| `generateRequestId`                | `crypto.randomUUID` | Makes the `x-request-id` value.                                            |
| `fetch`                            | `globalThis.fetch`  | The fetch to use, for tests.                                               |

`retryAfterMaxMs` (default `5000`) is deprecated in favour of `rateLimit`.

## Access tokens and the 401 retry

Section 7.2 of the identity standard puts the token attachment and the retry in
the transport rather than in every call site. Pass an `auth` provider and the
client reads the access token off it for every request and, on a 401, refreshes
once and replays the request once:

```ts
import { createApiClient } from '@webbpulse/api-client';
import { createAuthClient } from '@webbpulse/auth';

const auth = createAuthClient({ baseUrl: config.apiBaseUrl });
const client = createApiClient({ baseUrl: config.apiBaseUrl, auth });
```

`auth` is typed as `AuthTokenProvider`, which is two methods:
`getAccessToken(): string | null` and `refresh(): Promise<string | null>`. The
interface is declared here rather than imported, so this package does not depend
on `@webbpulse/auth` and anything satisfying those two methods will do.

- **The retry runs at most once, structurally.** `request` calls the single
  attempt path at most twice and has no loop, so a replay that also takes a 401
  throws rather than starting a second refresh. The replay also carries
  `skipAuthRetry` as a redundant guard.
- **A replay is safe for a POST**, which the transport retry would never do. The
  two cases are different: a 401 was rejected before it reached the handler, so
  nothing happened that a replay would repeat.
- **`refresh()` returning `null` means the session is gone.** The original 401
  is thrown and there is no replay.
- **`onUnauthorized` hears the final outcome only, exactly once per request.**
  It is called with the 401 or `GatewayDenialError` the request finally throws:
  the replay's, when the replay is still refused, or the original one when no
  replay happens because there is no `auth`, `refresh()` returned `null`, the
  call set `skipAuthRetry`, or the caller aborted. A 401 that the refresh and
  replay recover from is never reported, so a consumer can end the session
  there without second-guessing an ordinary expired token.
- **Concurrency is the auth client's problem, not this one's.** Ten parallel
  requests taking a 401 together call `refresh()` ten times, and the auth
  client's single flight collapses that into one rotation. Any other provider
  must do the same, because a second rotation of a consumed refresh token reads
  as reuse on the server.
- **A caller who aborted does not trigger a refresh.**
- **`skipAuthRetry: true` on a `RequestOptions` opts a call out.** The identity
  routes set it: `/api/auth/refresh` cannot refresh itself, and a 401 from
  `/api/auth/login` means the password was wrong.

`auth` takes precedence over `getAuthToken`, which stays for an application that
has not adopted the auth client yet. With no `auth` configured the behaviour is
exactly what it was before: one attempt, with a 401 reported to
`onUnauthorized` once.

## Step-up challenges

A route gated on a recent sign-in answers 401 with `error_code:
"STEP_UP_REQUIRED"`, a `max_age` in seconds, and `WWW-Authenticate: Bearer
error="insufficient_user_authentication", max_age=<n>`. The transport throws a
`StepUpRequiredError`, a subclass of `ApiError`, rather than a plain 401:

```ts
import { isStepUpRequired } from '@webbpulse/api-client';

try {
  await client.delete(`/workspaces/${id}`);
} catch (error) {
  if (isStepUpRequired(error)) {
    promptForPassword(error.maxAge);
  }
}
```

- **It never refreshes, replays or signs out.** A refresh keeps the token's
  `auth_time`, so a replay would earn the same answer. `request` rethrows it
  before the refresh path, `onUnauthorized` is not called, and
  `isUnauthorized` reads false, so nothing that ends a session on a 401 reacts.
- **The body decides first, the header second.** A cross-origin browser only
  reads `WWW-Authenticate` when the server lists it in
  `Access-Control-Expose-Headers`, so the envelope's `error_code` is the
  primary signal and the header covers a body that carried none.
- **`maxAge` is `number | undefined`**, from the body's `max_age` or else the
  header's `max_age` parameter.
- **Any other 401 is unchanged** and still takes the refresh and replay.
- **`skipUnauthorizedHandling: true` on a `RequestOptions`** reads a 401 as a
  refusal of what was sent: no refresh, no replay, no `onUnauthorized`. The
  auth client sets it on the step-up route, so a mistyped password during a
  step-up cannot sign the person out.

`apiErrorFromResponse(init, headers)` is the classifier the transport uses, for
a caller building errors from its own fetch. `@webbpulse/auth/react` has the
headless prompt gate, `useStepUp`, that parks the call and replays it.

## The `{ data, error }` envelope

The client throws, and that stays the default. A rejection is the contract both
application inventories recommended, because an envelope nobody is type forced
to check is an envelope call sites forget to check.

Adopting the client in an application whose call sites already read
`response.error` is the case the default does not serve. Converting the
transport and sixty call sites in one change has no safe intermediate state, so
the envelope is available as an opt in layer on top. Import it and the throwing
client is untouched underneath.

`toEnvelope(call)` wraps a single call:

```ts
import { toEnvelope } from '@webbpulse/api-client';

const { data, error } = await toEnvelope(() =>
  client.get('/projects/', { parse: ProjectsSchema })
);
```

`createEnvelopeClient(client)` wraps a whole client, with the same method names
and arguments as `ApiClient`:

```ts
import { createApiClient, createEnvelopeClient } from '@webbpulse/api-client';

const api = createEnvelopeClient(
  createApiClient({ baseUrl: config.apiBaseUrl }),
  {
    onError: console.error,
  }
);

const { data, error, status, requestId } = await api.get('/projects/', {
  parse: ProjectsSchema,
});
const posts = api.createDomainClient('/posts'); // envelope client, same prefix rules
api.client; // the throwing client, for a call site that has already moved
```

The result is `ApiEnvelope<T>`:

| Field       | On success            | On failure                                     |
| ----------- | --------------------- | ---------------------------------------------- |
| `data`      | the parsed body       | `null`                                         |
| `error`     | `undefined`           | one line from `formatApiErrorMessage`          |
| `status`    | the response status   | the status, when a response was received       |
| `requestId` | the echoed request id | the echoed request id, for an `ApiError`       |
| `cause`     | `undefined`           | the thrown value, for a caller that needs more |

`data` is typed `T | null` rather than `T`, so the compiler makes the caller
check. `EnvelopeOptions` takes `fallbackMessage` for a thrown value carrying no
readable message, and `onError` for reporting. The package logs nothing itself:
pass `console.error` to keep that behaviour, or route it to a real reporter.

Take the envelope as a migration step, not a destination. New code should hold
the throwing client and use `try`/`catch`.

## Bodies

A plain object is JSON encoded. `URLSearchParams`, `FormData`, `Blob` and
`ArrayBuffer` pass through untouched so the runtime sets its own content type,
including the multipart boundary. Do not set `Content-Type` yourself for
`FormData`: unlike axios, this client forwards the header you give it, and a
`multipart/form-data` value with no boundary is unparseable by the server.

## The WebbPulse error envelope

Every WebbPulse backend renders one error shape, built by `error_body` in the
shared `webbpulse` Python package and installed application wide by
`register_error_handlers`. A 404 from a route, a 422 from request validation and
a 500 from an unhandled exception all arrive like this:

```json
{
  "success": false,
  "status": 404,
  "message": "No such build list.",
  "request_id": "0199a1c2-...",
  "error_code": "BUILD_LIST_NOT_FOUND",
  "details": [{ "field": "id", "message": "unknown" }]
}
```

The four base fields are always present. `error_code` and `details` are omitted
entirely unless the service opted into them, which is why both are optional
here: an absent key and an explicit `null` are different answers and the backend
only ever produces the former.

`getErrorCode(error)` takes the `unknown` a `catch` binds and returns the
envelope's `error_code`, or `undefined` for anything that is not an `ApiError`
or carried no code, for branching on one failure without narrowing first.

`getWebbPulseError(error)` is the accessor, and it always returns a value:

```ts
try {
  await client.post('/build-lists', body);
} catch (error) {
  if (error instanceof ApiError) {
    const { message, errorCode, details, requestId, status } =
      getWebbPulseError(error);
    if (errorCode === 'DUPLICATE_NAME') {
      setFieldError('name', message);
    } else {
      toast.error(message);
    }
  }
}
```

- **`message` is always a renderable string.** For a body that is not an
  envelope it falls through the same chain `formatApiErrorMessage` walks, so a
  call site never needs a fallback of its own.
- **`errorCode` is `undefined` rather than absent** when the service has not
  enabled `error_codes`, which is what lets a `switch` on it be exhaustive.
- **`requestId` reads the body's `request_id` first and the response header
  second.** The same middleware writes both, so this is a fallback rather than a
  choice between two sources of truth, and it means a body that has been logged
  or forwarded still carries the id.
- **`status` comes from the response**, not from the body's copy of it. The two
  disagree only when something rewrote one of them, and the response is the one
  the browser actually saw.

The returned object is flat and camel cased. The body is snake case because
Python wrote it, and a consumer should not have to remember that `request_id` is
the spelling on this one object when every other field it touches is camel case.

`isWebbPulseErrorBody(value)` is the type guard behind it, exported for a call
site that holds a body rather than an `ApiError`. It narrows on `success ===
false` plus a string `message`, not on the full field set: `success: false` is
the discriminant that a FastAPI `detail` body and a bare `{ message }` both
lack, and requiring `status` and `request_id` too would fail closed against a
body that crossed a proxy which dropped a key, losing the message for no gain.

`formatApiErrorMessage` prefers the envelope's `message` when it is present, and
is otherwise unchanged: FastAPI's `detail` (string or validation array) and a
bare `message` are read exactly as before.

`errorMessage(error, fallback, options?)` is the one call a page makes in a
`catch`. It takes the `unknown` directly and always returns a renderable
sentence:

```ts
try {
  await client.post('/build-lists', body);
} catch (error) {
  toast.error(
    errorMessage(error, 'Could not save the build list.', {
      overrides: {
        PLAN_LIMIT_REACHED: (body) =>
          formatApiErrorMessage(body, 'This workspace is full.'),
      },
    })
  );
}
```

- **An `ApiError` with a structured body yields the server's wording**, read
  through `formatApiErrorMessage`: the envelope's `message`, a FastAPI `detail`
  string, or a 422's validation messages joined.
- **Everything else yields `fallback`**: a network failure, a timeout, a plain
  `Error`, a thrown non error, and an `ApiError` whose body is raw text such as
  a proxy's HTML page. Runtime text like `Failed to fetch` never reaches the
  page, and the synthesised `Request failed with status 500.` line never
  displaces the caller's wording.
- **`options.overrides` is keyed by `error_code`.** A matching override gets the
  parsed body and its return value replaces the server's message. An override
  that should only fill in when the server sent no sentence returns
  `formatApiErrorMessage(body, itsOwnWording)`, as above.

## `Retry-After` on a rate limit

A 429 is the one refusal where the server usually knows how long the caller
should wait, and it says so in a `Retry-After` header rather than in the body.
`ApiError` now keeps it, as `retryAfterSeconds`:

```ts
try {
  await client.post('/api/auth/reset', { email });
} catch (error) {
  if (error instanceof ApiError && error.status === 429) {
    const wait = error.retryAfterSeconds;
    setBanner(
      wait === undefined
        ? 'Too many requests. Try again shortly.'
        : `Too many requests. Try again in ${String(wait)} seconds.`
    );
  }
}
```

- **It is set only on the statuses this client already treats as retryable**:
  408, 425, 429, 500, 502, 503 and 504. A `Retry-After` on a 404 is not a wait
  a caller should act on, and surfacing one would put a countdown in front of a
  permanent failure.
- **Both RFC 9110 forms are read.** `Retry-After: 120` is delta-seconds and is
  taken as it stands. `Retry-After: Wed, 21 Oct 2026 07:28:00 GMT` is an
  HTTP-date and is turned into the seconds between the client's clock and that
  instant, rounded up and floored at zero, so a date already past reads as `0`
  rather than as a negative wait. An HTTP-date is only as good as the skew
  between the two machines, which is why the header's own specification prefers
  delta-seconds.
- **`undefined` means no usable hint**, whether the server sent no header or
  sent one that could not be read. Treat the value as a floor and keep whatever
  backoff the call site already has for the absent case.
- **Nothing else changed.** The field is additive: the retry policy, the
  statuses it retries on and the backoff are all what they were, and every
  existing construction of `ApiError` reads `undefined` on it.

`parseRetryAfter(value, now?)` and `retryAfterFromHeaders(status, headers)` are
exported for a call site holding a raw header or a `Response` rather than a
thrown `ApiError`.

## Polling, from `@webbpulse/api-client/react`

A separate entry point, so the core package stays framework free and an
application that only needs the client never pulls React into its bundle. React
is an optional peer dependency.

`usePolledQuery` keeps a panel current without a query layer. No react-query
and no new dependency: keyed queries share a small stale-while-revalidate cache
in the module, and that is the whole store.

```ts
import {
  usePolledQuery,
  useMutationWithRefetch,
} from '@webbpulse/api-client/react';

const { data, error, isStale, lastUpdatedAt, refetch } = usePolledQuery(
  ({ signal }) =>
    jobs.get('/', { query: { page }, signal }).then((r) => r.data),
  { intervalMs: 10_000, queryKey: ['jobs', page], auth, parse: JobsSchema }
);
```

With `parse`, `data` is typed by the parser and every value written to it,
including one read from the shared cache, is parsed first; a rejected value
lands in `error` as an `ApiResponseValidationError` and the held `data` stays.
Without it `data` takes the fetcher's own result type, so a fetcher that
already returns validated data, such as a client call with its own `parse` or a
typed API wrapper, is not parsed twice, and `initialData` and `placeholderData`
must have that type. Every value on the key is then trusted to have it, so share
a key only between fetchers of the same type. An untyped fetcher leaves `data`
as `unknown`.

- **The timer is a chained `setTimeout`**, measured from the end of one fetch to
  the start of the next rather than on a fixed `setInterval`, so a fetch slower
  than the interval cannot stack requests behind itself. `intervalMs` defaults
  to 30000.
- **A failure backs off** exponentially from the interval with jitter, capped at
  `maxBackoffMs` (default 15 seconds) and never below the interval, and a
  success resets it. `data` is left alone by a failure, so a panel keeps the
  last good value with the error beside it rather than blinking empty.
- **Every attempt has a deadline.** `attemptTimeoutMs` (default 30000, 0
  disables it) covers the whole attempt: the `waitForToken` wait and the
  fetcher, including any token refresh and the body read. An attempt that
  outlives it is aborted through its signal, rejects with
  `PolledQueryTimeoutError`, counts as a failure, and the next poll starts a new
  attempt, so a hung refresh or body read cannot stall the loop.
- **A watchdog restarts a stalled loop.** When no attempt has started or
  settled within `stallTimeoutMs` while the document is visible, polling
  restarts, and the check runs again the moment the document returns to
  visible. The default is `max(intervalMs, maxBackoffMs)` plus the attempt
  deadline, the longest gap a healthy loop can leave, and 0 disables it.
- **Focus, visibility and reconnect respect `staleTimeMs`.** `refetchOnFocus`
  refetches when the window regains focus, `refetchOnVisible` pauses the timer
  while the document is hidden and refetches on the way back, and
  `refetchOnReconnect` refetches when the app comes back online. All three
  default to `true`, which reads only when the key's data is older than
  `staleTimeMs` (default `intervalMs`, so 30 seconds at the default interval),
  was invalidated, or the last attempt failed. A return to the tab fires
  visibility, focus and activity together; on fresh data that sends nothing
  and the timer carries on from the last read, and on stale data it sends one
  read. Freshness is the key's, so a read by any query on the key counts. Pass
  `'always'` to read on every trigger whatever the data's age, the behaviour
  before 0.28, and `false` to never read on it. The refetch on the first
  activity after an idle spell follows the same rule, and reads every time
  when `refetchOnFocus` is `'always'`. A background tab that polls is a bill
  and a battery drain for data nobody is reading. `hiddenIntervalMs` keeps a
  hidden tab polling at that slower pace instead of pausing it (default 0,
  which pauses).
- **Idle tabs back off.** Once the page has seen no pointer, key, wheel, touch
  or focus activity for `idleAfterMs` (default 2 minutes), each poll stretches
  the interval by `idleBackoffMultiplier` (default 2) up to `maxIdleIntervalMs`
  (default 5 minutes, never below `intervalMs`). The first activity afterwards
  refetches once and returns to `intervalMs`. At the defaults a visible but
  untouched tab on a 30 second interval makes 18 requests an hour instead of
  120, and `idleAfterMs: 0` turns it off. One set of page listeners is shared by
  every query, and `subscribeToActivity` and `idleForMs` are exported for other
  idle aware code. The watchdog allows for an idle stretched wait, so it never
  cuts one short.
- **Conditional polling with ETags.** The fetcher context carries `etag`, the
  validator of the data held for the current key, and `headers`, which holds
  `If-None-Match` once there is one. A fetcher that sends those headers and
  resolves to `polledResponse(response)` has the response `ETag` remembered and
  a 304 keeps the held `data`, with its identity, writing no data or error
  state, so nothing memoised on `data` recomputes:

  ```ts
  usePolledQuery(
    ({ signal, headers }) =>
      jobs.get('/', { signal, headers }).then(polledResponse),
    { queryKey: ['jobs'], auth, parse: JobsSchema }
  );
  ```

  The client resolves a 304 rather than throwing when the request sent
  `If-None-Match` or `If-Modified-Since`, with `status` 304 and `data`
  undefined. Weak validators (`W/"..."`) are sent back as received. The ETag is
  dropped on a key change, on a 200 without one, and when the fetcher returns a
  plain value, which polls exactly as before. A 304 with no data held rejects
  with `PolledQueryNotModifiedError` and the next poll reads in full. Across
  origins the API must list `If-None-Match` in `Access-Control-Allow-Headers`
  and `ETag` in `Access-Control-Expose-Headers`, or the browser hides the
  validator.

- **Keyed queries share a cache.** Each serialised `queryKey` holds its data,
  ETag and read time in one module scoped entry. A query mounting on a key the
  cache holds, or changing to one, paints that data at once with `isLoading`
  false and reads again only once the entry is older than `staleTimeMs` or was
  invalidated, sending the held ETag so the revalidation is usually a 304.
  Queries on one key share one read: the first to poll starts it, the rest join
  it, and all of them take the result and restart their timers from it, so the
  key is polled once per interval of its fastest subscriber. `refetch()` and
  `invalidateQueries` mark the entry for a read, including an entry no mounted
  query holds. An entry nothing has held for `cacheTimeMs` (default 5 minutes)
  is evicted. A query with no key keeps a private entry and behaves as before.
- **`clearPolledQueryCache()`** drops every entry's data and ETag, and reads in
  flight no longer write into the cache. Call it on sign-out and on a switch
  that changes what an unscoped key means, such as a workspace switch. Mounted
  queries keep what they show and read afresh on their next poll.
- **`prefetchPolledQuery(key, fetcher, options)`** warms an entry, for example
  on hover, so the query mounted next paints at once. It skips an entry fresher
  than `staleTimeMs` (default 30 seconds), joins a read already in flight, and
  resolves once the read settles without ever rejecting:

  ```ts
  onMouseEnter={() =>
    void prefetchPolledQuery(['issue', id], ({ signal, headers }) =>
      issues.get(`/${id}`, { signal, headers }).then(polledResponse)
    )
  }
  ```

- **`setPolledQueryData(key, dataOrUpdater, { updatedAt?, cacheTimeMs? })`**
  writes a value into an entry without reading. The entry takes it as a read at
  `updatedAt` (default now), so it is fresh by `staleTimeMs`, and every mounted
  query on the key shows it at once. The value is raw, as the fetcher would
  resolve it, and each query runs it through its own `parse`. An updater
  receives what the key holds (or undefined) and writes nothing when it
  returns undefined. A read already in flight for the key is superseded:
  whatever it answers, a 304 included, the written value stays. Seed detail
  entries from a list response so opening an item paints at once and sends
  nothing, writing only keys that hold nothing so a list poll never replaces a
  full record:

  ```ts
  usePolledQuery(
    ({ signal }) =>
      issues.get('/', { signal }).then(({ data }) => {
        for (const issue of data) {
          const key = ['issue', issue.id];
          if (getPolledQueryData(key) === undefined) {
            setPolledQueryData(key, issue);
          }
        }
        return data;
      }),
    { queryKey: ['issues'], auth }
  );
  ```

  A list row that is only part of the detail record is better passed as
  `placeholderData` than written, because a written value counts as fresh.

- **`getPolledQueryData(key, parse?)`** reads what the cache holds for a key
  without reading from the network: the raw value, or the parsed one when given
  a parser, and undefined when the key holds nothing or the parser rejects it.
- **`initialData` and `placeholderData`** seed a single query. `initialData`
  (with `initialDataUpdatedAt`, default now) is written to the key's entry when
  it holds nothing and counts as fresh by `staleTimeMs`, so the query sends no
  read until it goes stale. `placeholderData` is shown but never cached: `data`
  holds it with `isPlaceholderData` true, `isLoading` false and `isStale` true,
  and the query reads at once; the first read replaces it. Both are raw values
  run through `parse`.
- **Requests are de-duplicated.** A focus event landing on top of an interval
  tick is handed the running promise rather than starting a second request, and
  `refetch()` while one is in flight returns that one, unless it is past its
  deadline, in which case a new attempt replaces it.
- **An invalidation during a read is not dropped.** `invalidateQueries(key)`
  landing while a read for the key is in flight queues one follow-up read once
  it settles, however many invalidations arrive, and the follow-up's answer
  wins. Several queries on the key share that one follow-up rather than each
  sending its own. A read that settles after a later one has landed never
  overwrites it.
- **The in-flight request is aborted on unmount**, and the signal the fetcher
  receives should be passed straight to the client as `{ signal }`.
- **`auth` honours the token readiness the client already exposes.** Given a
  provider with `waitForToken`, the first fetch waits on it, so a query mounted
  during boot reads with the restored session instead of going out anonymous and
  rendering a 401. An application on `@webbpulse/auth` passes `useQueryAuth()`
  from `@webbpulse/auth/react` rather than writing the adapter itself; the
  option stays a plain `{ waitForToken }`, so this package needs no dependency
  on that one.
- **`enabled: false`** stops the timer, drops any pending backoff and aborts an
  in-flight request, while keeping the last data on screen.
- **`isStale` and `lastUpdatedAt`** carry the age of the data. `staleTimeMs`
  defaults to `intervalMs`, so data reads stale once its replacement is due.
- **`queryKey` identifies the query**, not just its invalidation channel. Put
  the filters and the page cursor the fetcher closes over into the key, as
  `['jobs', page, status]`, and changing them starts a fresh query: the timer
  and any backoff reset, a fetch goes out immediately unless the cache holds
  the new key fresh, the refetch subscription
  moves to the new key, and a response still in flight for the previous key is
  dropped rather than landing under the new one. Keys compare by a stable
  serialisation rather than by identity, so an array built inline on every
  render restarts nothing while its segments hold, and a caller whose key never
  changes sees the behaviour it always had. Remounting a list on a React `key`
  to force a re-read is no longer needed.
- **A change to a key the cache does not hold clears `data` and raises
  `isLoading`**, unlike a failed poll,
  which keeps the last value. The previous key's rows answer a different
  question, so page one's list under a page two heading would be wrong rather
  than merely stale. A caller that would rather hold the old page while the new
  one loads keeps its own copy across the change.
- **`isLoading` means no data or error yet.** It reads true only while the query
  is enabled and no fetch for the current key has settled, so background polls,
  hidden-tab polls and refetches never raise it. A query enabled late, such as
  one waiting on an admin flag, reads true from the render that enables it; a
  disabled query reads false.

`useMutationWithRefetch` wraps a write so the related queries refetch the moment
it lands, rather than waiting out the rest of their interval:

```ts
const { mutate, isMutating } = useMutationWithRefetch(
  (name: string) => jobs.post('/', { name }),
  ['jobs', page]
);
```

The invalidation is a notification rather than a cache write: each listening
query goes and reads again, so the server stays the only source of truth and a
write never has to know the shape of what the queries hold. Nothing is
invalidated when the write rejects, and the keys are read when `mutate` runs
rather than when the hook renders, so a key built from current props names what
the component is showing now. `invalidateQueries(keys)` and
`subscribeToRefetch(key, listener)` are exported from the root entry for a call
site outside React, alongside `serializeQueryKey(key)` for one that needs the
comparison itself. An array of primitives is one array key, so `['jobs', 1]`
invalidates that key rather than the two keys `jobs` and `1`; pass a list of
keys as an array holding at least one array key, `[['jobs', 1], 'counts']`.

`reset()` clears `error` and `isMutating` for a form that dismisses a failure or
walks away from a write. A write still in flight at the reset settles for its
caller as usual, but no longer writes to the hook's state.

## Paged lists, from `@webbpulse/api-client/react`

A list view draws page one the moment it arrives and reads later pages only
when the user asks for them. `usePagedList` is that contract: it makes exactly
one request on mount, and page two goes out only when `fetchNext` is called,
typically from a "Load more" button or a scroll sentinel.

```ts
import { usePagedList } from '@webbpulse/api-client/react';

const { items, hasMore, isLoading, isFetchingNext, error, fetchNext } =
  usePagedList({
    queryKey: ['issues', teamId],
    fetchPage: async (cursor, { signal }) => {
      const { data } = await client.get('/issues/', {
        parse: IssuePageSchema,
        query: { team_id: teamId, cursor },
        signal,
      });
      return { items: data.issues, nextCursor: data.next_cursor };
    },
  });
```

The fetcher maps the backend's body into a `CursorPage`: `items` and the
`next_cursor` the API returned. A null, undefined or empty cursor ends the
list, and so does a page that hands back the cursor it was read with. `items`
is null until page one resolves and then holds every row read so far, in
order. `hasMore` is true while another page can be read. A failed later page
keeps the rows already read and sets `error`; calling `fetchNext` again retries
it. A second `fetchNext` while one is in flight does nothing.

`queryKey` names the list and every filter the fetcher closes over. Changing it
starts again from page one without showing the previous key's rows, and
invalidating it with `invalidateQueries` or `useMutationWithRefetch` reloads
from page one. `refetch()` does the same on demand. `enabled: false` reads
nothing.

A list that should pick up new rows on its own takes `refetchInterval`, in
milliseconds, with the `getKey` that identifies a row. It is off by default, and
`getKey` is required whenever it is set, which the options type enforces:

```ts
const { items, hasMore, fetchNext } = usePagedList({
  queryKey: ['issues', teamId],
  fetchPage: readIssuePage,
  refetchInterval: 15_000,
  getKey: (issue) => issue.id,
});
```

Each tick reads page one only, through `usePolledQuery`, and merges it in: rows
whose key is new go on top in page-one order, and rows already held are replaced
in place. Pages read beyond page one, the stored cursor and `hasMore` stay as
they were, so `fetchNext` after a tick reads the page it would have read anyway,
and a later page that repeats a row replaces it rather than listing it twice.
Ticks pause while the document is hidden and resume when it is visible again. A
tick in flight is aborted when the key changes, the list reloads or the hook
unmounts, and a failed tick leaves the list as it was.

When more than a page of new rows arrives between ticks, page one shares no row
with the rows held and the rows between them are unread. The list then starts
again from the fresh page one: later pages are dropped, a page in flight is
aborted, and `fetchNext` reads on from there. `useAllPages` drains again and
keeps its old rows on screen until it is done.

A tick also drops rows it can tell were deleted. A held row page one no longer
lists is dropped when it sits above the last held row page one still lists, or
anywhere when page one is the whole list and every page has been read. Rows
that new rows pushed off page one are kept, since page one cannot say whether
they still exist.

For a list in creation order, such as a comment thread, pass
`order: 'oldest-first'` with `refetchInterval`. Each tick then re-reads the
last page read rather than page one: rows already held are replaced in place,
rows that page no longer lists are dropped, new rows are appended at the
bottom, and once the page fills and gains a next cursor, `hasMore` turns true
so `fetchNext` reads on. A `useAllPages` drain with `oldest-first` reads that
next page itself and keeps the rows it last completed on screen meanwhile.

The rows a list reads live in the shared polled query cache under its
`queryKey`, as a `PagedListSnapshot` of the rows, the next cursor and the page
count. A list mounted again on the key, such as after navigating away and back,
draws them at once with `isLoading` false and no request in the way, and
`fetchNext` carries on from the cached cursor. Once the snapshot is older than
`staleTimeMs` (the `refetchInterval`, or `DEFAULT_POLL_INTERVAL_MS` without
one), a list that does not poll re-reads the pages it holds in the background
and swaps them in together; a failed re-read keeps the rows and sets `error`.
`refetch()` and `invalidateQueries` on the key still start over from page one.
The entry is kept while a list is mounted on it and evicted `cacheTimeMs` after
the last one unmounts, and `persistPolledQueryCache` stores it like any query.
Give a list its own key, never one a `usePolledQuery` also reads. Pass `auth`
to wait for a token before the first read.

`prefetchPagedList({ queryKey, fetchPage })` warms page one, for example on
hover, so the list mounted afterwards draws without waiting. It skips the read
while the key is fresh and never rejects. `isPolledQueryStale(key, staleTimeMs)`
and `retainPolledQuery(key, cacheTimeMs)` are the cache primitives the lists
use, for other caches built on the same store.

Reading every page is an explicit opt-in. `useAllPages` drains the list one
page after another and returns `items` only once the last page has arrived, so
it costs a request per page before anything draws. It requires a `reason` from
the closed `FullFetchReason` union; omitting it or passing any other string
fails type-check:

| Reason                  | When                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `export`                | Writing the whole set to a file or the clipboard.                                                             |
| `bulk-edit`             | Applying one change to every matching row.                                                                    |
| `client-side-aggregate` | A count, sum or chart the backend cannot compute.                                                             |
| `completeness-critical` | A view that is wrong, not merely short, when rows are missing, such as a picker that must offer every option. |

```ts
import { useAllPages } from '@webbpulse/api-client/react';

const { items, isLoading, error } = useAllPages({
  reason: 'export',
  queryKey: ['issues', teamId, 'export'],
  fetchPage: readIssuePage,
});
```

A new reason is a change to this package, reviewed like any other, rather than
a string a call site can invent.

A drain that runs from a click or inside another read, such as an export
button, uses `readAllPages` from the core `@webbpulse/api-client` entry rather
than a hand-written cursor loop. It takes the same `reason`, reads every page
one after another, stops at a cursor it has already read with, and resolves
with all the rows. `signal` aborts it between pages and is passed to each page
read. `maxPages` caps it: when the list has pages left past the cap, it rejects
with a `PageLimitError` that carries the rows read, `pageCount` and
`nextCursor`, so a capped read never passes for a complete one. The
`webbpulse-perf/no-full-drain` rule does not report a call to it, so no
eslint-disable is needed.

```ts
import { readAllPages } from '@webbpulse/api-client';

const issues = await readAllPages({
  reason: 'export',
  fetchPage: readIssuePage,
  signal,
});
```

A drained list is cached the same way, and a remount returns it at once. A
cached snapshot that stops short of the last page, such as a prefetched page
one, is not drawn: the drain reads every page first. A stale drained list is
re-drained in the background and swapped in only once the last page lands.

`useAllPages` takes the same `refetchInterval` and `getKey` as `usePagedList`,
with `getKey` required whenever the interval is set. A tick re-reads page one
only and merges it in by `getKey`, exactly as above; the later pages already
drained are not read again. A bounded set whose changes land on page one, such
as a picker's options, stays live this way without a request per page per tick:

```ts
const { items } = useAllPages({
  reason: 'completeness-critical',
  queryKey: ['environments', projectId],
  fetchPage: readEnvironmentPage,
  refetchInterval: 30_000,
  getKey: (environment) => environment.key,
});
```

Both hooks infer the row type from `fetchPage`, so `getKey`'s parameter needs no
annotation when `fetchPage` is a variable or an inline function. The exception
is a generic helper called inline, such as
`fetchPage: pageFetcher((options) => api.listFlags(options))`: TypeScript
defers a generic call that returns a function until after it has fixed the
types of `getKey`'s parameter, so the row comes out as `unknown`. Hoist the
helper call into a variable, or annotate the parameter, as
`getKey: (flag: Flag) => flag.key`.

## Load states, from `@webbpulse/api-client/react`

`useLoadState` turns a query's state into one of five states, so a view
renders a loading state rather than empty-value text such as "No project"
while data is on its way. It renders nothing and carries no styles; each
product draws the states in its own design.

```tsx
import { useLoadState } from '@webbpulse/api-client/react';

const state = useLoadState(useQuery({ queryKey, queryFn }));
switch (state.status) {
  case 'idle-pending':
    return <Reserved />;
  case 'loading':
    return <Skeleton />;
  case 'error':
    return <Failure error={state.error} />;
  case 'empty':
    return <NoProjects />;
  case 'ready':
    return <ProjectList projects={state.data} />;
}
```

- `idle-pending`: still waiting, under the show delay. Render nothing visible,
  or reserved space only, so a fast load never flashes. The delay is
  `delayMs`, 150 ms (`DEFAULT_LOAD_STATE_DELAY_MS`) by default, and restarts
  with each new wait.
- `loading`: still waiting, past the delay. Placeholder data counts as
  waiting.
- `error`: the load failed with no real data held. A failed background
  refetch that keeps data stays `ready`.
- `empty`: the data is null or undefined, or `isEmpty(data)` holds (an empty
  array by default).
- `ready`: `data` is narrowed to the resolved value.

It accepts a TanStack Query result, the same flags by hand
(`{ isPending, isError, data, isEmpty, delayMs }`), a `usePolledQuery` result,
or a `usePagedList` or `useAllPages` result, whose rows are the data. Pass
`{ isEmpty, delayMs }` as the second argument for any of them.

## Infinite lists and the "N+" count

A WebbPulse list endpoint answers with one body shape, the TypeScript half of
Python's `webbpulse.listing.PagedResponse[T]`:

```ts
interface PagedResponse<T> {
  items: readonly T[];
  next_cursor: string | null;
  total: number | null;
  total_is_lower_bound: boolean;
}
```

`pagedResponseParser(itemParser)` validates it at the boundary, every row
included, for `client.get`'s `parse` option; `parsePagedResponse(value,
itemParser)` does the same on a value in hand. `total` and
`total_is_lower_bound` may be absent on the wire and read as null and false.
The server counts only on page one, the request with no cursor, and sends a
null `total` on every later page.

`useInfiniteList`, from `@webbpulse/api-client/react`, is `usePagedList` with
the paging wired to scroll. Its `fetchPage` returns the parsed body as is:

```tsx
import { pagedResponseParser } from '@webbpulse/api-client';
import { Count, useInfiniteList } from '@webbpulse/api-client/react';

const list = useInfiniteList({
  queryKey: ['issues', teamId],
  fetchPage: async (cursor, { signal }) =>
    (
      await client.get('/issues/', {
        query: { team_id: teamId, cursor },
        signal,
        parse: pagedResponseParser(IssueSchema),
      })
    ).data,
});

return (
  <>
    <h2>
      Issues (<Count {...list} placeholder="…" />)
    </h2>
    {list.items?.map((issue) => (
      <IssueRow key={issue.id} issue={issue} />
    ))}
    {list.error !== null && <button onClick={list.retry}>Retry</button>}
    {list.hasMore && <div ref={list.sentinelRef} />}
  </>
);
```

- `sentinelRef` is a callback ref for an element at the end of the list. The
  hook watches it with an IntersectionObserver, with `rootMargin` (default
  `400px`) and an optional `root`, and reads the next page whenever it is in
  view, page after page while it stays there.
- A virtualiser that never mounts a sentinel calls `onRangeChange(endIndex)`
  with the last rendered row's index instead. The next page is read once that
  index is within `rangeThreshold` rows (default 10) of the end.
- At most one request is in flight. A trigger that arrives meanwhile is
  ignored, and unmounting or changing `queryKey` aborts the read in flight.
- A failure sets `error` and stops automatic loading. Nothing retries on its
  own: `retry()` re-reads whatever failed, whether page one, the next page or
  the background re-read of a cached list, and resumes. `fetchNext()` reads the next page on demand, error or not.
- `total` and `totalIsLowerBound` come from page one and stay while later
  pages report null. They are cached with the rows, so a list mounted again on
  its key has them at once. A `prefetchPagedList` fetcher that warms one returns
  `total` and `totalIsLowerBound` beside `items` and `nextCursor`.
  `loadedCount` is the rows read so far.
- `refetchInterval` and `getKey` work exactly as for `usePagedList`, with
  `getKey` required whenever the interval is set. So do `staleTimeMs`,
  `cacheTimeMs` and `auth`; `cacheTimeMs: 0` makes a list in a dialog start
  from page one each time it opens.
- The hook renders nothing and carries no styles.

`formatCount({ total, totalIsLowerBound, loadedCount, hasMore }, locale?)`,
from `@webbpulse/api-client`, formats the count with `Intl.NumberFormat`:

| State                         | Example  |
| ----------------------------- | -------- |
| `total` is a lower bound      | `1,000+` |
| `total` is exact              | `1,234`  |
| no `total`, more pages remain | `50+`    |
| no `total`, fully loaded      | `50`     |

`<Count>` renders that string as a bare text node, with no element and no
classes, or its `placeholder` (nothing by default) while `isLoading` is true.
A `useInfiniteList` result spreads straight into either.

## The list-end trigger, from `@webbpulse/api-client/react`

`useListEndTrigger` is the sentinel `useInfiniteList` uses, on its own, for a
list paged some other way, such as `usePagedList` or a grouped load:

```tsx
import { useListEndTrigger } from '@webbpulse/api-client/react';

const trigger = useListEndTrigger({
  hasMore: page.hasMore,
  loading: page.isFetchingNext,
  onLoadMore: page.fetchNext,
});

return <div ref={trigger.ref} />;
```

- `ref` is a callback ref for an element at the end of the list. The hook
  watches it with an IntersectionObserver, with `rootMargin` (default `400px`,
  `DEFAULT_LIST_END_ROOT_MARGIN`) and an optional `root`, and calls
  `onLoadMore` when it comes into range.
- It never calls `onLoadMore` while `loading` is true or `hasMore` is false.
  When `loading` clears while the element is still in range, it calls it
  again, so a short page is followed by the next one. Pass `pageCount` when a
  page can resolve at once, before `loading` ever renders as true; a change of
  it does the same.
- `onLoadMore` is read through a ref; a new identity does not call it again.
- `attached` is true while the trigger is live on an element.
- Without IntersectionObserver the element counts as in range as soon as the
  ref is set: `attached` turns true and `onLoadMore` is called straight away,
  never while `loading` or without `hasMore`, and again each time `loading`
  clears while `hasMore` holds. A list that loads early beats rows that can
  never be reached. `useInfiniteList` behaves the same way through it.
- Changing the element or unmounting disconnects the observer.
- The hook renders nothing and carries no styles; the foot, its count text,
  skeleton and Retry stay in the product.

### Testing a list end, from `@webbpulse/api-client/testing`

A page renders its rows before React runs the effect that starts the
observer, so a test that fires its fake observer straight after the rows
appear can find nothing watching. Await `waitForListEndTrigger()` first:

```ts
import { waitForListEndTrigger } from '@webbpulse/api-client/testing';

await screen.findByText('50+ issues');
await waitForListEndTrigger();
act(() => {
  fakeObserver.fire(true);
});
```

It resolves once `count` triggers (default 1) are attached, and rejects after
`timeoutMs` (default 1000, `DEFAULT_LIST_END_WAIT_MS`).
`attachedListEndTriggerCount()` reads the current number. The entry imports
no test runner, testing library or React, and nothing in the main or `react`
entries imports it, so it never reaches an application bundle.

## Persisting the cache, from `@webbpulse/api-client/react`

`persistPolledQueryCache` keeps the shared `usePolledQuery` cache in IndexedDB,
so a reload paints the last read at once and an offline session still has
something to show. It is opt in: nothing is stored until it is called.

```tsx
import { persistPolledQueryCache } from '@webbpulse/api-client/react';

const persistence = persistPolledQueryCache({
  namespace: `${user.id}:${workspace.id}`,
  prefixes: ['issues', ['projects', workspace.id]],
});
await persistence.ready;
root.render(<App />);
```

- **`ready` hydrates the cache.** Stored records go into the cache marked for
  a read, so a query paints them with `isLoading` false and `isStale` true and
  revalidates through the usual conditional GET with the stored ETag. A query
  mounted before `ready` resolves is handed the stored data when it lands. A
  key that already holds data read this session is left alone.
- **Only listed prefixes are written.** A key is written when its segments
  start with one of `prefixes`, compared the way `serializeQueryKey` compares
  keys, so `'issues'` covers `['issues', 'open']` but not `'issues-archive'`.
  Keep anything sensitive out of the list.
- **`exclude` carves keys out.** `exclude` takes prefixes read the same way,
  and a key matching one is never written even under a listed prefix, so
  `prefixes: ['members'], exclude: [['members', 'directory']]` persists the
  member list without the admin directory. A stored record on an excluded key
  is dropped on load.
- **Writes are debounced.** Each settled read is written `writeDelayMs` later
  (1 second by default), in one batch, and pending writes flush on `pagehide`
  and when the page is hidden. `flush()` writes them now.
- **Caps.** Records written under another `version` (default 1), older than
  `maxAgeMs` (7 days) or beyond `maxEntries` (200, newest kept) are dropped on
  load. A read over `maxEntryBytes` (1,000,000 characters of JSON) is not
  written, and its older copy is deleted. Bump `version` when the shape of the
  stored data changes.
- **Never throws.** During server rendering, without IndexedDB, in private
  mode, over quota or on a blocked database, the persister turns itself off
  (`active` false) and the cache carries on in memory.

### Gotchas

- **Clear the namespace on sign out.** Call `persistence.clear()`, or
  `clearPersistedPolledQueries(namespace)` from code that does not hold the
  persister. Both stop writes before they delete, so a read settling during
  sign out is not written back. They never reject.
- **Or clear every namespace.** `clearAllPersistedPolledQueries()` stops the
  running persister and deletes every namespace in its store and in the
  IndexedDB store, so sign out does not need to remember each workspace it
  persisted. `listPersistedNamespaces()` lists the namespaces held. Both take
  an optional `store`, never reject, and resolve to nothing or an empty list
  during server rendering or without IndexedDB. A custom `QueryCacheStore`
  needs the optional `clearAll` or `listNamespaces` methods for these to reach
  it; both built-in stores implement them.
- **Tie it to the signed-in session.** Give each sign-in its own random id,
  keep it in a record every tab shares, such as a local storage entry, and
  begin the session before persisting:

  ```tsx
  const session = {
    id: signIn.id,
    keeps: (namespace: string) => namespace.startsWith(`${user.id}:`),
  };
  await beginQueryCacheSession({
    ...session,
    isCurrent: () => readSignIn()?.id === signIn.id,
  });
  persistPolledQueryCache({
    namespace: `${user.id}:${workspace.id}`,
    prefixes: ['issues'],
    store: createQueryCacheSessionStore(session),
  });
  ```

  - Call `beginQueryCacheSession` only after a sign-in, or at page start once
    the server confirmed who is signed in. It ends any other session and
    deletes the namespaces `keeps` refuses. It rejects when storage fails, and
    with `QueryCacheSessionEndedError` when `isCurrent` returns false.
    Catch it and carry on: the store then refuses and the cache stays in
    memory.
  - The store never begins a session. Each call checks the session in the
    transaction it reads or writes in, and rejects with
    `QueryCacheSessionEndedError` if the session never began or has ended, in
    any tab. Only `clearAll` is not checked, so sign out always works.
  - On sign out, change the shared record first, then call
    `clearAllPersistedPolledQueries()`, which ends the session in every tab.
    `isCurrent` runs inside the begin transaction, so with this order a begin
    that was delayed or retried cannot outlast the sign out.
  - Stores from `createIndexedDbQueryStore` are not checked.

- **One persister at a time.** A second call stops the first, which is how a
  workspace switch moves to a new namespace. Call `clearPolledQueryCache()`
  as well when the switch should not paint the old workspace's data.
- **Stored data must survive a structured clone.** Class instances come back as
  plain objects and a function fails the write, which turns persistence off.
- **Tests.** Pass `store: createMemoryQueryCacheStore()` or an IndexedDB store
  from `createIndexedDbQueryStore({ indexedDB })` built on `fake-indexeddb`,
  and call `persistence.stop()` in `afterEach` before `clearPolledQueryCache()`.

## Online status

`useOnline()` from the React entry reads `false` only once the API has been
unreachable for a grace period, so one dropped request after a laptop wakes
does not flash an offline notice. `navigator.onLine` being false reads offline
at once. `isOnline()` with `subscribeToOnline(listener)` serve code outside
React.

How a spell of trouble runs:

- A request that fails at the network layer starts it. The API is probed at
  once, then again after 1s, 2s, 4s and so on, capped at 30s.
- Any response or probe answer, of any status, ends it at once with no offline
  reading. A blip is usually disproved in under a second.
- Trouble that lasts the grace period, 15s by default, reads offline until a
  response or probe answers.
- Window focus, the document turning visible and a browser `online` event probe
  at once and restart the backoff. The focus and visibility listeners exist only
  while there is trouble, and every timer is cleared when it ends.

Each client supplies its own probe: a credential-free GET of `probePath`,
resolved against `baseUrl` (default `'/'`), sent as `no-cors` in a browser so
CORS and auth never matter. Any HTTP answer counts, so the path need not exist.
Set `probePath: null` for a client that should supply no probe. A fetcher that
calls `fetch` directly can call `reportNetworkFailure(probe?)` and
`reportNetworkSuccess()` from the root entry.

`configureReachability(options)` tunes the shared signal once at startup.
Options left out return to their defaults, so a bare call resets it.

| Option        | Default | Meaning                                                 |
| ------------- | ------- | ------------------------------------------------------- |
| `graceMs`     | `15000` | How long trouble lasts before reading offline.          |
| `probeBaseMs` | `1000`  | The wait before the second probe, doubled each failure. |
| `probeMaxMs`  | `30000` | The cap on the wait between probes.                     |
| `probe`       | `true`  | Whether to probe at all.                                |

`{ graceMs: 0, probe: false }` restores the behaviour before 0.23: offline on
the first failure, online on the next response or `online` event. Tests that
assert on offline reads usually want it in `beforeEach`, with
`reportNetworkSuccess()` and `configureReachability()` in `afterEach`.
`probeReachabilityNow()` probes at once when there is trouble, and
`subscribeToNetworkRecovery(listener)` hears each spell end, whether or not it
lasted long enough to read offline.

Every mounted, enabled `usePolledQuery` refetches as soon as the signal flips
from offline to online, whether from a browser `online` event or a response
that proves the network is back, instead of waiting out its interval or error
backoff. A query with an attempt in flight lets it finish and goes again at
once only when it fails. A query paused in a hidden document waits for the
document to become visible, as usual.

## Read sharing, rate limits and gateway denials

Three opt in policies run inside the client's one retry loop, so a request is
never retried by two policies in series. All three are off by default.

```ts
const client = createApiClient({
  baseUrl: '/api',
  auth,
  shareReads: { freshMs: 2000 },
  rateLimit: { maxWaitMs: 60_000, retries: 4, pauseAll: true },
  treatGatewayDenialAsUnauthorized: true,
});
```

- **`shareReads: { freshMs }`.** Identical GETs in flight together send one
  request, however long it takes, and a successful answer is reused for
  `freshMs`. Identical means the same URL, credentials mode and headers, so
  two bearer tokens never share. The conditional headers (`If-None-Match`,
  `If-Modified-Since`) are left out, so polled queries under different keys
  that hold different ETags for one URL still share a read: a 200 answers
  every caller, and a 304 answers only the callers that sent the same
  validators, while the rest read again together with their own. Any write,
  from any client on the page, empties the reuse window. A caller that aborts
  leaves the others waiting; the request itself aborts only once nobody is
  left on it.
- **`rateLimit`.** A 429 is waited out up to `retries` times. The wait comes
  from `Retry-After`, then `RateLimit-Reset`, then `X-RateLimit-Reset`, then
  the `RateLimit` field's `t=`, each read as delta seconds, epoch seconds or
  an HTTP date; with none of them it is a jittered backoff from `baseWaitMs`
  (1000). A named wait beyond `maxWaitMs` is thrown at once instead of
  stalling. A 429 whose envelope `error_code` is in `passThroughCodes`
  (`['TOO_MANY_ATTEMPTS']`) is a lockout and goes straight to the caller.
  `pauseAll` (false) holds every request from the client and its domain
  clients for the wait. `replayUnsafe` (false) replays POST, PUT, PATCH and
  DELETE too; set it only when every limiter in front of the API refuses
  before the handler runs. The retry budget is separate from `retries` for
  transient failures. `rateLimitWaitMs(headers)` is exported for a call site
  holding a raw `Response`. Unset, a 429 keeps the older handling governed by
  the deprecated `retryAfterMaxMs`.
- **`treatGatewayDenialAsUnauthorized`.** An API Gateway authorizer denies an
  expired token with a bare `403 {"message":"Forbidden"}`, never a 401. With
  this set, that exact body on a request that sent a bearer token throws a
  `GatewayDenialError` whose `status` is 401, so the refresh and replay run.
  A backend 403 carries the WebbPulse envelope and passes through untouched.
  A denial that the refresh and replay recover from never reaches
  `onUnauthorized`. One that survives them, such as an access gate's own
  cookies expiring, or one with no replay because the refresh found no
  session, reaches it once as a `GatewayDenialError`; check
  `isGatewayDenial(error)` there to send the page to the gate's sign-in rather
  than ending the session.

Call `clearSharedReads()` in a test setup file and on sign out. It forgets
every shared read and lifts every rate limit pause.

## Testing

Since 0.19.0 the keyed `usePolledQuery` cache lives at module scope, so it
outlives a test. Without a reset, a later test that mounts a query on the same
key paints the earlier test's data and skips the read its fetcher stub expects.
Call `clearPolledQueryCache()` from `@webbpulse/api-client/react` in
`afterEach`, after Testing Library's `cleanup()`. Once `cleanup()` has
unmounted every query no entry is held, so the reset drops every entry and its
eviction timer:

```ts
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { clearPolledQueryCache } from '@webbpulse/api-client/react';

afterEach(() => {
  cleanup();
  clearPolledQueryCache();
});
```

Register the file under `test.setupFiles` in the vitest config.

## Exports

`ApiClient`, `createApiClient` with the type `ApiClientOptions`,
`REQUEST_ID_HEADER`, the response parsing helpers `parseResponse` and
`nullableParser` with `ApiResponseValidationError` and
`isResponseValidationError`, the auth contract type
`AuthTokenProvider`, the error types `ApiError`,
`ApiNetworkError`, `ApiTimeoutError` and `StepUpRequiredError` with
`isStepUpRequired`, `apiErrorFromResponse` and `STEP_UP_REQUIRED_ERROR_CODE`, the message formatters
`formatApiErrorMessage` and `errorMessage` with the types `ErrorMessageOptions` and
`ErrorMessageOverride`, the WebbPulse error envelope reader
`getWebbPulseError` and `getErrorCode` with the guard `isWebbPulseErrorBody` and the types
`WebbPulseErrorBody` and `WebbPulseErrorInfo`, the rate limit helpers
`parseRetryAfter`, `retryAfterFromHeaders` and `rateLimitWaitMs`, the fetch
policies `clearSharedReads` and `DEFAULT_PASS_THROUGH_CODES` with the types
`SharedReadsOptions` and `RateLimitOptions`, the gateway denial
`GatewayDenialError` with `isGatewayDenial` and `isGatewayDenialBody`, the URL helpers `joinUrl` and
`serializeQuery`, the full drain `readAllPages` with `PageLimitError` and the
types `ReadAllPagesOptions`, `FullFetchReason`, `CursorPage`, `PageFetcher` and
`PageFetchContext`, the paged body schema `parsePagedResponse` and
`pagedResponseParser` with the type `PagedResponse`, the count formatter
`formatCount` with the type `CountState`, the opt in envelope layer `toEnvelope`,
`createEnvelopeClient` with the types `ApiEnvelope`, `EnvelopeClient` and
`EnvelopeOptions`, and the refetch bus `invalidateQueries`,
`subscribeToRefetch` and `serializeQueryKey` with the types `QueryKey`,
`QueryKeyPart` and `Unsubscribe`, the online signal `isOnline`,
`subscribeToOnline`, `reportNetworkFailure`, `reportNetworkSuccess`,
`configureReachability`, `probeReachabilityNow` and
`subscribeToNetworkRecovery` with the constants `DEFAULT_OFFLINE_GRACE_MS`,
`DEFAULT_PROBE_BASE_MS` and `DEFAULT_PROBE_MAX_MS` and the types
`ReachabilityOptions` and `ReachabilityProbe`, and the
persistence stores `createIndexedDbQueryStore`, `createMemoryQueryCacheStore`
and `QUERY_CACHE_DATABASE_NAME` with the types `PersistedQuery`,
`QueryCacheStore` and `IndexedDbQueryStoreOptions`.

`@webbpulse/api-client/react` adds `usePolledQuery` and
`useMutationWithRefetch`, the load state hook `useLoadState` with the constant
`DEFAULT_LOAD_STATE_DELAY_MS` and the types `LoadState`, `LoadStatus`,
`LoadStateIdlePending`, `LoadStateLoading`, `LoadStateError`,
`LoadStateEmpty`, `LoadStateReady`, `LoadStateOptions`, `LoadStateInput`,
`LoadSource`, `QueryLoadSource`, `PolledLoadSource` and `PagedLoadSource`, the paged list hooks `usePagedList` and
`useAllPages` with `prefetchPagedList`, the infinite list `useInfiniteList` with `Count`,
`DEFAULT_INFINITE_ROOT_MARGIN`, `DEFAULT_INFINITE_RANGE_THRESHOLD` and the
types `InfiniteListOptions`, `InfiniteListBaseOptions`, `InfiniteListResult`,
`InfinitePageFetcher` and `CountProps`, the list-end trigger `useListEndTrigger` with
`DEFAULT_LIST_END_ROOT_MARGIN` and the types `ListEndTriggerOptions` and
`ListEndTriggerResult`, the paged list types `CursorPage`, `PageFetcher`, `PageFetchContext`,
`PagedListOptions`, `PagedListBaseOptions`, `PagedListPollingOptions`,
`PagedListStaticOptions`, `PagedListResult`, `PagedListSnapshot`, `PagedListOrder`,
`PrefetchPagedListOptions`, `AllPagesOptions`, `AllPagesReasonOptions`, `AllPagesResult` and
`FullFetchReason`, the constants `DEFAULT_POLL_INTERVAL_MS`,
`DEFAULT_MAX_BACKOFF_MS`, `DEFAULT_ATTEMPT_TIMEOUT_MS`, `DEFAULT_IDLE_AFTER_MS`,
`DEFAULT_MAX_IDLE_INTERVAL_MS`, `DEFAULT_IDLE_BACKOFF_MULTIPLIER`,
`DEFAULT_CACHE_TIME_MS` and `IF_NONE_MATCH_HEADER`, the cache controls
`clearPolledQueryCache`, `prefetchPolledQuery`, `getPolledQueryData`,
`setPolledQueryData`, `isPolledQueryStale` and
`retainPolledQuery`, the persister
`persistPolledQueryCache`, `clearPersistedPolledQueries`,
`clearAllPersistedPolledQueries` and `listPersistedNamespaces` with the
`DEFAULT_PERSIST_*` constants, `useOnline`, the errors `PolledQueryTimeoutError` and
`PolledQueryNotModifiedError`, `polledResponse` with the class
`PolledResponse`, the activity tracker `subscribeToActivity` and `idleForMs`,
and the types `PolledQueryOptions`, `PrefetchPolledQueryOptions`,
`PolledQueryResult`, `PolledQueryFetcher`,
`PolledQueryContext`, `ConditionalResponse`, `MutationWithRefetch`,
`PersistPolledQueryCacheOptions` and `PolledQueryPersistence`.

`@webbpulse/api-client/testing` exports `waitForListEndTrigger`,
`attachedListEndTriggerCount`, the constant `DEFAULT_LIST_END_WAIT_MS` and the
type `WaitForListEndTriggerOptions`.
