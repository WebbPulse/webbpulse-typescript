# @webbpulse/auth

The frontend half of the WebbPulse unified identity standard, sections 7.1 to
7.3. Framework free, with the React bindings in a separate entry so an
application importing only the core never pulls React into its bundle.

```ts
import { createAuthClient } from '@webbpulse/auth';
import { createApiClient } from '@webbpulse/api-client';

const auth = createAuthClient({
  baseUrl: config.apiBaseUrl,
  parseUser: UserReadSchema,
  loadUser: (client) =>
    client.get('/users/me', { parse: UserReadSchema }).then((r) => r.data),
  onSessionEnded: () => router.navigate('/login'),
});

const client = createApiClient({ baseUrl: config.apiBaseUrl, auth });
```

```tsx
import { createAuthContext } from '@webbpulse/auth/react';

export const { AuthProvider, useAuth, useAuthClient } =
  createAuthContext<UserRead>();

<AuthProvider client={auth} onSessionEnded={() => navigate('/login')}>
  <App />
</AuthProvider>;

const { status, user, isAuthenticated, login, logout } = useAuth(); // user: UserRead | null
```

## Installing

`@webbpulse/api-client` is a peer dependency, accepted from 0.27.0 up to the
next major, so install it alongside this package:

```bash
npm install @webbpulse/auth @webbpulse/api-client
```

A peer keeps one copy of api-client in the app. As a regular dependency, an
api-client minor release outside auth's caret range made npm nest a second
copy under auth, with its own error classes and React context, so `instanceof`
checks and `AuthProvider` stopped seeing the app's client.

React (18 or 19) is an optional peer, needed by every entry point except the
core and `/browser`. `react-router-dom` 7 is an optional peer that only
`@webbpulse/auth/react-router` needs.

## Typed users are parsed, not asserted

The user is typed only where it is validated: at the client, never in a hook.

- **`createAuthClient<User>` needs `parseUser` or `loadUser`.** `parseUser`
  takes a function `(value: unknown) => User` or any object with a `parse`
  method (a zod or valibot schema fits) and checks the user a token response
  embeds. `loadUser` reads the user itself, typically through
  `client.get(path, { parse })`. An embedded user the parser rejects is
  dropped, `loadUser` is tried, and when nothing recovers a user the
  `ApiResponseValidationError` lands in `state.error`; its message carries no
  response body. With `loadUser` and no `parseUser` the embedded user is
  ignored and `loadUser` supplies it.
- **`createAuthClient(options)` with neither** stays untyped: the user is
  `unknown`, taken as the API sent it.
- **`createAuthContext<User>()`** returns a provider and hooks bound to a typed
  context. Its provider takes an `AuthClient<User>` and renders the untyped
  `AuthProvider` too, so every untyped hook (`useAuth`, `useQueryAuth`,
  `useStepUp`, ...) keeps working beneath it. A typed hook outside its own
  provider throws.
- **The package-level `useAuth`, `useAuthClient`, `useAuthState` and
  `useSignInFlow` are untyped** and take no type argument. Migrating from
  `useAuth<User>()`: create the context once with `createAuthContext<User>()`
  and use its hooks and provider.

## How the session is held

The access token lives in a private field and nowhere else: no `localStorage`,
no `sessionStorage`, no readable cookie, no module level variable. The refresh
token is an httpOnly cookie scoped to `Path=/api/auth`, so every call sets
`credentials: 'include'`.

- **One refresh is in flight at a time.** The server treats a second
  presentation of a consumed refresh token as reuse and revokes the whole
  family, so a concurrent rotation would sign out a healthy session.
- **The proactive refresh fires at 80% of `expires_in`.** Move it with
  `proactiveRefreshRatio`, or set `disableProactiveRefresh` in a test or under
  server side rendering, where a dangling timer keeps the process alive.
- **A first time visitor with no cookie is not a session ending.** They get
  `status: 'anonymous'`, a null `sessionEnded` and no `onSessionEnded` call.
- **`status` is one field**: `unknown`, `loading`, `authenticated` or
  `anonymous`. The distinct `unknown` prevents a frame of signed out UI on first
  paint.
- **`loadUser` receives a client that carries the access token**, so a route
  behind the gateway authorizer resolves. Passing your own `client` option opts
  out of that: give it a `getAuthToken` of your own.

### Offline

The token never touches storage, so a reload with no connection cannot restore
a session: the refresh cookie is only usable by reaching the refresh endpoint.
What the client does instead, from the online signal in `@webbpulse/api-client`:

- **An offline reload renders anonymous and tries again.** The startup refresh
  failing at the network layer resolves `initialize` to null with the error in
  `error`, then runs the startup refresh again with backoff, unless a sign-in
  or an MFA challenge has started since.
- **Going offline mid-session is not a sign-out.** A refresh that fails at the
  network layer, such as the proactive one, keeps the user and status, records
  the `ApiNetworkError` in `error` and fires no `onSessionEnded`. The held token
  is dropped at its expiry, so `hasAccessToken` turns false and an expired token
  is never sent. The refresh runs again on its own; a refusal then ends the
  session as usual.
- **Retries back off on their own.** A refresh that failed at the network layer
  is retried after `refreshRetryBaseMs` (default 1000), doubling each time up to
  `refreshRetryMaxMs` (default 30000), with no call from the app. It also runs
  at once when the shared reachability signal in `@webbpulse/api-client` sees
  the network answer again. Retrying stops on success, on sign-out, on
  `dispose()` and on any failure that is not at the network layer, such as a 401.
- **Other server errors are unchanged.** A timeout or a 500 ends the session as
  before. A refresh endpoint that fails at the network layer while the rest
  of the API answers, such as a CORS fault, keeps the session held with every
  authenticated call answering 401 until the refresh succeeds.
- **`SessionManager` is unchanged**: any refresh failure leaves it anonymous.

### When the server asks a refresh to wait

A 429 or a 503 from the refresh endpoint says nothing about the session, so it
is not a sign-out.

- **Mid-session**, the user and status stay, the `ApiError` is in `error`, and
  `onSessionEnded` does not fire. The refresh runs again after `Retry-After`, or
  after the backoff above when that is longer. Until then `refresh` resolves to
  null without a request, and the held token is dropped at its expiry, so
  requests made after that go out without one.
- **On a page load**, the status stays `loading` for the whole wait, and never
  turns `anonymous` because of it. Requests that wait for the token stay unsent.
  The wait can last up to an hour, so an app that shows a spinner or hides its
  sign-in page while `loading` needs a view for `retryAt`.
- **`retryAt` in the auth state** is when the next try runs, in epoch
  milliseconds, and null while nothing waits. Show a "couldn't check your
  session yet" view, with a way to sign in, when `status` is `loading` and
  `retryAt` is set.
- **Signing in and signing out work throughout**, and either ends the wait. A
  failed sign-in returns to `loading` and the wait goes on. A 401 ends the
  session as usual.

### When the server does not confirm a sign-out

`logout` always signs the client out and resolves to what the server said.

- **`confirmed`** means everything asked for was ended, and **`partial`** that
  this session was ended but `logout({ everywhere: true })` did not reach every
  other one, so don't say "signed out everywhere".
- **`unconfirmed`** means the request was refused, failed or got no answer, so
  the session may still be open on the server. `signOutUnconfirmed` in the auth
  state says the same for as long as it holds. Show "your sign-out is not
  confirmed yet" rather than "signed out".
- **The next page load finishes it.** The session id, and never a token or an
  account, is kept in `localStorage` from before the request is sent until the
  server confirms it, for up to 90 days, so a reload during a slow sign-out
  doesn't undo it. A refresh that answers
  with that session ends it before `loadUser`, `bootData` or any state sees it. A
  refresh that answers with another session, or with a 401, settles the matter. Only
  this device's session is ended this way: a failed
  `logout({ everywhere: true })` has to be asked for again after signing in.
- **The same page repeats the request only when the server says it may**, with a
  503 whose `error_code` is `SIGN_OUT_INCOMPLETE`. That happens at most three
  times, never before `Retry-After`, and only where Web Locks keep it apart from
  a sign-in in another tab. Signing in from any tab stops it.
- **No refresh is sent after a sign-out** until someone signs in or the page
  reloads.
- **With storage blocked, or a token that carries no `sid`**, nothing is kept and
  the outcome is the only sign.

## Which flag a route guard gates on

`status` moves to `'loading'` for the duration of every session call, so a guard
gating on it unmounts whatever is driving that call, and a login form unmounted
mid-request loses the MFA challenge about to arrive. Gate on these instead. From
0.10.5:

| Flag              | Means                                                             | Gate this on it           |
| ----------------- | ----------------------------------------------------------------- | ------------------------- |
| `isLoading`       | The session has never settled. Latches false on the first answer. | The first-paint spinner.  |
| `isBusy`          | A session call is in flight, settled or not.                      | A button spinner, a form. |
| `isAuthenticated` | A session is held, including during a call on a live session.     | A redirect.               |

```tsx
const { isAuthenticated, isLoading } = useAuth();

if (isLoading) return <Spinner />;
if (!isAuthenticated) return <Navigate to="/login" replace />;
return <Outlet />;
```

`isAuthenticated` is not a bare `status === 'authenticated'`: `useAuth` keeps it
true while a call is in flight and the token is still held, and `useSession`
does the same from `hadUser`, so a guard cannot eject a signed in user
mid-refresh. A guest guard that bounces a signed in user off the login page
waits on `!isBusy` as well, so it does not fire mid-login.

### The route guards, from `@webbpulse/auth/react-router`

`RequireAuth` and `RequireGuest` render their children, or the nested route
through an `Outlet`, and redirect otherwise. `fallback` shows while the session
settles.

```tsx
import { RequireAuth, RequireGuest } from '@webbpulse/auth/react-router';

<Routes>
  <Route
    element={
      <RequireGuest
        home="/"
        signInPath="/login"
        identityOrigin={identityOrigin()}
        fallback={<Spinner />}
      />
    }
  >
    <Route path="/login" element={<SignIn />} />
  </Route>
  <Route element={<RequireAuth signInPath="/login" fallback={<Spinner />} />}>
    <Route path="/" element={<Home />} />
  </Route>
</Routes>;
```

- **`RequireAuth`** sends a signed-out visitor to `signInPath` with the location
  they wanted in router state as `state.from`. `returnVia: 'query'`, or a
  function that returns it, also writes `?returnTo=`, which survives a provider
  round trip that drops router state. With `requireVerifiedEmail`, a user whose
  `email_verified` is `false` sees `unverified` instead of the route.
- **`RequireGuest`** sends a signed-in visitor to a safe `?returnTo=` path, then
  a safe `state.from`, then `home`, and never back to `signInPath`. It keeps the
  form mounted while `isBusy`. `handOffPaths` lists the identity routes it may
  leave the app for; `onHandOff` replaces the default `location.assign`.
- **`useRequireAuth` and `useRequireGuest`** return the decision without acting
  on it: a `kind` of `loading`, `render`, `redirect`, `handoff` or `unverified`.
- **`resolveReturnPath(returnTo, state, home, signInPath)`** is the destination
  rule `RequireGuest` uses.

## Reading and writing the user

```ts
auth.setUser(user); // no request, no rotation, leaves `status` alone
await auth.reloadUser(); // re-reads through `loadUser`, rotates nothing
await auth.refreshSession(); // rotates the token, then re-reads
```

Use these rather than `refresh` after a profile edit: every rotation is a chance
for the reuse detector to end a healthy session. A 401 from `reloadUser` ends
the session as a failed refresh does and resolves to null; any other failure
leaves the session alone and lands in `error`.

Use `refreshSession` when a server side change is carried by a token claim, such
as a confirmed address. It rotates first, so a page that mounts on the new profile
already holds a token the API accepts. With no session held it resolves to null
without a request.

## Boot data on the token response

A product can read its own boot data, such as a workspace list, off the token
response that settles the session instead of requesting it after sign-in:

```ts
const auth = createAuthClient<User>({
  baseUrl,
  parseUser: UserReadSchema,
  bootData: receiveBootData({
    parse: BootSchema,
    onBoot: (boot) => queryClient.setQueryData(['workspaces'], boot.workspaces),
    onError: (error) => reportError(error),
  }),
});
```

- **The startup refresh honours an embedded `user`.** When `parseUser` accepts
  it, `loadUser` is not called, as on a login.
- **Only the `boot` field reaches `onBoot`**, parsed by the required `parse`; the
  token and the rest of the body never do.
- **When it arrives:** on a response that settles the session, which is the
  startup refresh, a login, an MFA completion, a sign-up and a handoff exchange.
  Proactive and on-401 refreshes leave it alone.
- **`onBoot` runs before `status` becomes `'authenticated'`**, so queries
  mounted on that status find the cache seeded.
- **A rejected value or a throwing `onBoot` goes to `onError`** and leaves the
  session alone; an absent or null `boot` calls nothing. Either way the product
  falls back to its own boot requests.
- **The product clears what `onBoot` seeded.** The library stores nothing, so
  clear the seeded cache in `onSessionEnded` and when the account changes, as
  with any other query cache.

## The session ending, from React

`AuthState.sessionEnded` carries the `AuthSessionEndedError` for the current
ending, or null. Read it with `useSessionEnded`, or off `useAuth` and
`useAuthState`. `AuthProvider` also takes an `onSessionEnded` prop, which fires
on top of the client's own option:

```tsx
<AuthProvider
  client={auth}
  onSessionEnded={(error) => {
    navigate(error.reason === 'logged-out' ? '/' : '/login?expired=1');
  }}
>
```

- It fires on an ordinary 401 expiry, which is why `error` cannot stand in:
  `error` stays null on a 401 refusal.
- Exactly once per ending, StrictMode's double mount included. The handler need
  not be memoised.
- It does not fire when the startup refresh found no cookie.
- `sessionEnded` clears on the next successful `login` or `initialize`. A failed
  login leaves it alone.

`reason` is `'refresh-failed'`, `'logged-out'`, `'no-session'`,
`'account-changed'` or `'account-unknown'`.

### One account per client

A client stays tied to the account it first loaded with, read from the token's
`sub` claim and available as `getAccountId()`. When a refresh answers with a
token for a different account, or one whose account cannot be read:

- the token is dropped before it is stored, and `refresh` and `waitForToken`
  resolve to null,
- the session ends once with reason `'account-changed'`, without calling the
  server's sign-out, and the other tabs still tied to that account end too,
- no refresh runs again until a sign-in or a reload, and
- `@webbpulse/api-client` rejects each request made under the earlier account
  with `AccountChangedError` instead of sending, resending or replaying it. A
  401 that arrives for such a request rejects the same way, without calling
  `onUnauthorized`.

Clear what the page shows and reload it:

```ts
onSessionEnded: (error) => {
  if (error.reason === 'account-changed') {
    window.location.reload();
  }
},
```

Signing in with a password, a second factor, a passkey, a sign-up or a handoff
ties the client to the new account.

The access token must be a JWT with a non-empty string `sub`. With no account
known yet, a token without one is refused and the client is left signed out with
an `AuthSessionEndedError` whose reason is `'account-unknown'`: a sign-in
rejects with it, and a page load leaves it in `error`. A refused sign-in also
ends the client's earlier session. The server's sign-out is not called, so the
cookie that sign-in set remains, and the next page load is refused the same way.
Show the error rather than reloading.

## Testing a component under the provider

`@webbpulse/auth/testing` builds a real `AuthClient` fixed in a session, so the
guards in `@webbpulse/auth/react-router` and every hook read it exactly as they
do in the app, with no module mock and no runner dependency:

```tsx
import {
  createAuthWrapper,
  createStubAuthClient,
} from '@webbpulse/auth/testing';

render(<App />, { wrapper: createAuthWrapper(createStubAuthClient({ user })) });
render(<App />, {
  wrapper: createAuthWrapper(createStubAuthClient('signed-out')),
});
render(<App />, {
  wrapper: createAuthWrapper(createStubAuthClient('loading')),
});
```

`createAuthWrapper` renders `AuthProvider` with `initializeOnMount={false}`;
pass `{ provider: auth.AuthProvider }` for a typed context from
`createAuthContext`. `initialize`, `refresh`, `waitForToken` and `logout`
answer from the stub's session without a request, and `logout` moves it to
signed out. Every other method rejects with an `ApiNetworkError` naming the
stub, so spy on the ones the component calls. `client.moveTo({ user })` and
`client.patch({ pendingMfa })` change the session mid-test; wrap them in
`act` once a tree is mounted. `stubAuthState(session)` gives the full
`AuthState` for a hook or reducer test.

### Driving a real client through a stubbed `fetch`

When the test should exercise the client's own state machine (a refresh that
fails, a passkey ceremony, the exact request a flow sends), build a real
client over a stubbed `fetch` instead. The helpers are runner agnostic too:
spies record their calls in plain arrays rather than returning a runner's mock.

```tsx
import {
  createAuthWrapper,
  mockFetch,
  signedInAuthClient,
  stubAuthClient,
  stubAuthenticator,
  unauthorizedResponse,
} from '@webbpulse/auth/testing';

const api = mockFetch({
  'POST /api/auth/refresh': { body: { access_token: 't', expires_in: 600 } },
  'GET /api/things': (request) => ({ body: { q: request.query.get('q') } }),
});
const client = stubAuthClient<User>({ fetch: api.fetch, user });
render(<Page />, {
  wrapper: createAuthWrapper(client, { initializeOnMount: true }),
});
expect(api.requests.map((r) => `${r.method} ${r.path}`)).toContain(
  'POST /api/auth/refresh'
);

const signedOut = stubAuthClient<User>({
  fetch: () => Promise.resolve(unauthorizedResponse()),
});
const signedIn = signedInAuthClient(user);
const authenticator = stubAuthenticator('cred-1');
const withPasskeys = stubAuthClient<User>({
  fetch: api.fetch,
  webAuthn: authenticator,
});
```

- `stubAuthClient(options)` is `createAuthClient` with retries and the
  proactive refresh timer off, `baseUrl` `https://api.test`
  (`STUB_API_BASE_URL`), and `loadUser` answering `options.user`. Every other
  client option passes through. Without a `fetch` every request answers 401,
  so the client settles anonymous.
- `signedInAuthClient(user)` answers every request with a live token
  (`STUB_ACCESS_TOKEN`), so it reports `user` once initialized.
- The client starts unsettled: wrap it with
  `createAuthWrapper(client, { initializeOnMount: true })`, or
  `await client.initialize()` before rendering.
- `stubAccessToken(accountId, id)` builds a token the client accepts. A token
  that names no account, such as `'token'`, is refused.
- `mockFetch(routes, options)` serves a route table keyed
  `"<METHOD> <path>"`. A route answers with `{ status, body }`, a `Response`,
  or a function of the recorded request. `requests` holds every request
  (method, url, path, query, parsed body, headers) in order and `unrouted` the
  ones no route matched; `route(key, response)` adds or replaces a route
  mid-test. An unknown route answers a 404 envelope naming it, or rejects with
  `{ unrouted: 'reject' }`.
- `stubAuthenticator(credentialId)` stands in for `navigator.credentials`,
  answering every ceremony with one credential and recording the options of
  each call in `createCalls` and `getCalls`.
- `jsonResponse(body, status)`, `tokenResponse(token, expiresIn)`,
  `unauthorizedResponse(message)` and `errorResponse(status, message)` build
  the responses the identity service sends.

There is deliberately no `renderWithAuth`: compose `createAuthWrapper` with
your runner's `render` and your router's `MemoryRouter`, so this entry stays
free of any test runner, testing library or router.

A hand-written object stub still works for the untyped hooks: `AuthProvider`
calls `initialize` on mount and `useAuthState` calls `getState` and
`subscribe`, so those three are the floor, and every other method is bound on
first read. Reading a key the stub does not implement is what throws, naming
the method. Each wrapper is cached per client instance, so it is stable in a
dependency array.

## MFA

```ts
const outcome = await auth.login({ email, password });
if (outcome.mfaRequired && outcome.factors.includes(PASSKEY_FACTOR)) {
  await auth.completeMfaWithPasskey({ ticket: outcome.ticket });
} else if (outcome.mfaRequired) {
  await auth.completeTotp({ ticket: outcome.ticket, code });
}

await auth.enrolTotp(); // { secret, provisioningUri }
await auth.activateTotp({ code }); // { recoveryCodes }
await auth.disableTotp({ code }); // { ok: true }
await auth.regenerateRecoveryCodes({ code }); // { recoveryCodes }
await auth.stepUp({ code }); // adopts a fresher access token
await auth.stepUp({ password }); // the same, from the account password
await auth.stepUpWithPasskey(); // the same, from a passkey assertion
```

The first login leg answers 200 with the challenge, not 401: nothing was
refused, so `mfaRequired` is a branch on success. The ticket is also in
`state.pendingMfa` for a component that navigated between the two steps.

Enrol, show the QR from `provisioningUri` with `secret` as the typed fallback,
then activate with the first code. The factor is inactive until activation, and
recovery codes exist only from then. This package renders no QR code; hand the
URI to a generator such as `@webbpulse/qrcode`.

- **Every `code` takes a TOTP code or an unspent recovery code**, told apart by
  shape, on all four routes that verify one.
- **Both secrets are shown exactly once.** No route reads a seed back, and the
  server stores only hashes of the recovery codes. `regenerateRecoveryCodes`
  replaces every code, so it cannot recover a lost printout. Say so on screen.
- **`invalid-code` is one refusal covering six causes**, so the second login leg
  cannot reveal which accounts have TOTP. Render `outcome.message`.
- **`completeMfaWithPasskey({ ticket })` answers the challenge with a passkey**
  when `factors` includes `PASSKEY_FACTOR`. The options leg takes the ticket
  without spending it, so a dismissed prompt leaves `state.pendingMfa` in place
  for a retry or for `completeTotp`. The verify leg spends the ticket whatever
  the answer and stores the session exactly as `completeTotp` does. It settles
  through the passkey refusals: `rejected`, `ticket-invalid` (the ticket expired
  or was spent; sign in again), `unavailable` (`PASSKEY_FACTOR_DISABLED`),
  `no-passkeys`, `rate-limited`, `cancelled` and `unsupported`.
- **`stepUp` is not a second login.** No refresh family starts and the cookie is
  untouched. The new token carries a fresh `auth_time` and a widened `amr`, and
  is adopted into the store, so it is not in the outcome.
- **`stepUpWithPasskey` is the same step-up run against a factor** rather than a
  typed code, for gating a sensitive action on a passkey. It runs an options leg
  scoped to the signed-in caller, with `userVerification: 'required'`, then
  verifies the assertion on the step-up route itself, adopting the token exactly
  as `stepUp` does. It needs a session, so it rejects with
  `AuthSessionEndedError` rather than opening a prompt with no token, and it
  settles through the passkey refusals: `rejected`, `unavailable`,
  `rate-limited`, `cancelled`, `unsupported` and `no-passkeys`. The last means
  the account has no passkey enrolled; offer `stepUp` with a code instead.
- **`stepUp({ password })` confirms the account password** for an account with
  no second factor. It settles `invalid-password` on a wrong password and
  `rate-limited` on the lockout, keeping the session either way. Every step-up
  call, by password, code or passkey, reads a 401 from the step-up route as a
  refusal: it never refreshes, replays or reaches `onUnauthorized`.
- **`authTime()` and `isRecentlyAuthenticated(maxAgeSeconds)`** read the held
  token's `auth_time` claim, unverified, so a product can prompt before a
  sensitive call instead of after its refusal. Both are on `useAuth()` too. The
  server's `STEP_UP_REQUIRED` stays the authority.

Refusal reasons: `invalid-code`, `invalid-password`, `already-enabled`, `no-pending-enrolment`,
`rate-limited`, `unavailable`. These return outcomes rather than throwing, and
reject only for a network failure, a 500, or a 401 the client could not repair.
`rate-limited` carries `retryAfter` in seconds, read from `Retry-After` first
and the body's `retry_after` second. A second-factor lockout (`code`
`TOO_MANY_ATTEMPTS`) sends the header only.

`paths`: `totpEnrol`, `totpActivate`, `totpDisable`, `recoveryCodes`, `stepUp`,
`stepUpPasskeyOptions`, `loginMfaPasskeyOptions`, `loginMfaPasskeyVerify`.

### The sign-in flow

`useSignInFlow` from `@webbpulse/auth/react` runs the password step and the
second factor as one state machine. It is headless: the product draws the form.

```tsx
const flow = useSignInFlow({ onDone: () => navigate('/') });

flow.stage.kind; // 'credentials' | 'second-factor' | 'done'
await flow.submitPassword(email, password);
await flow.submitCode(code); // a TOTP or recovery code
await flow.submitPasskey();
```

- **The `second-factor` stage carries `factors`**, `totp` and `passkey` as the
  account allows, and never an empty list.
- **`message` is set whenever a submit failed.** `error` is the
  `AuthErrorCode`, or null for a failure the contract does not model. An expired
  MFA ticket returns to `credentials`.
- **`beginSecondFactor({ ticket, factors })`** continues from a challenge
  another path issued, such as an OAuth callback.
- **`restart()`** returns to `credentials`. `busy` is true while a submit is in
  flight, and further submits are ignored until it settles.

## Step-up prompts

`useStepUp` from `@webbpulse/auth/react` is the headless gate for a call the
server refuses with `STEP_UP_REQUIRED`. It holds state and callbacks only; the
product renders its own prompt.

```tsx
const stepUp = useStepUp();
const { mutate } = useMutationWithRefetch(
  stepUp.withStepUp((id: string) => api.delete(`/workspaces/${id}`)),
  'workspaces'
);

{
  stepUp.open && (
    <ConfirmPasswordDialog
      maxAge={stepUp.maxAge}
      error={stepUp.error?.message}
      busy={stepUp.pending}
      onSubmit={(password) => stepUp.submit({ password })}
      onCancel={stepUp.cancel}
    />
  );
}
```

- **`withStepUp(fn)` parks the refused call** and opens the prompt, so its
  caller's promise stays pending and a wrapped `mutate` stays `isMutating`.
  Any other outcome passes straight through.
- **`submit(method)` takes `{ password }`, `{ code }` or `{ passkey: true }`.**
  On success the prompt closes and every parked call replays once, its caller
  settling with the replay. A second challenge on the replay reaches the caller
  rather than reopening. A refusal or a throw lands in `error`, the prompt
  stays open, and `submit` resolves false.
- **`cancel()` rejects every parked call with `StepUpCancelledError`**, whose
  `cause` is the challenge. Unmounting with calls parked does the same. A
  mutation's `reset()` clears the resulting error.
- **`maxAge` is the strictest** `max_age` among the parked challenges.

### The step-up dialog

`useStepUpDialog(gate, options)` holds the state of the "Confirm it is you"
dialog around a reactive gate, so each product keeps only its markup and copy.

```tsx
const gate = useStepUp();
const dialog = useStepUpDialog(gate, {
  rememberFactorKey: 'webbpulse-terraform.step-up-factor',
  defaultFactor: 'code',
});

{
  gate.open && (
    <ConfirmIdentityDialog
      factor={dialog.factor}
      onFactorChange={dialog.setFactor}
      error={dialog.error === null ? dialog.message : copyFor(dialog.error)}
      busy={dialog.busy}
      locked={dialog.lockedUntil !== null}
      onSubmit={(value) => dialog.submit(value)}
      onPasskey={() => dialog.submitPasskey()}
      onCancel={dialog.cancel}
    />
  );
}
```

- **`factor` is `code` or `password`**, the typed way to confirm; a passkey is
  its own action, `submitPasskey()`. It starts on the factor remembered under
  `rememberFactorKey`, or `defaultFactor` (`password` by default).
- **`submit(value)` confirms under the selected factor.** A code is trimmed and
  a password sent as typed. It resolves true once the gate replays its parked
  calls, and false without a request for a blank value or while locked.
- **The factor that worked is remembered** in `localStorage` under
  `rememberFactorKey`. Without a key, storage is never touched.
- **`error` is an `AuthErrorCode`** for the product to map to its own copy,
  with `message` the server's sentence. A thrown error maps the way
  `useSignInFlow` maps one; `error` null with a `message` is a failure the
  contract does not model. A dismissed passkey prompt leaves both null.
- **A `rate-limited` refusal sets `lockedUntil`** to when the wait ends, from
  the refusal's `retryAfter` or `lockoutFallbackSeconds` (60 by default). It
  returns to null on its own. A passkey still runs while locked.
- **`cancel()` closes the gate** and returns the factor to its starting value.
  It is ignored while a submit is in flight. A lockout stays.

### Proactive step-up

`useStepUp({ mode: 'proactive' })` asks for a fresh proof before a sensitive
call, for a server that records whether a call was stepped up rather than
refusing one that was not. Nothing is parked: the product proves first, then
makes the call.

```tsx
const stepUp = useStepUp({ mode: 'proactive' });

useEffect(() => {
  if (open && stepUp.stage === 'idle') void stepUp.prove({ passkey: true });
}, [open, stepUp.stage]);

{
  stepUp.stage === 'code' && (
    <CodeForm
      error={stepUp.error?.message}
      busy={stepUp.pending}
      disabled={stepUp.locked}
      onSubmit={(code) => stepUp.prove({ code })}
      onSkip={hasSecondFactor ? undefined : stepUp.skip}
    />
  );
}
```

- **`stage` is `idle`, `code` or `done`.** `prove(method)` takes the same
  `{ password }`, `{ code }` or `{ passkey: true }` as `submit`, resolves true
  once proven and moves `stage` to `done`.
- **A passkey that cannot be used moves to `code`** rather than failing: no
  passkeys on the account, no WebAuthn in the browser, a dismissed prompt, a
  refusal or a throw. The first three leave `error` null; a refusal or a throw
  lands in `error`.
- **`skip()` marks the step-up done** with no proof, for an account with no
  second factor. Whether an account qualifies is the product's call.
- **`reset()` returns to `idle`** for a closed prompt. A lockout stays.
- **A `rate-limited` code or password locks those methods.** `locked` is true,
  `lockedFor` counts down the whole seconds left, and `error` is the refusal
  until the wait is over. A code or password resolves false without a request
  while locked; a passkey still runs. The wait is the refusal's `retryAfter`,
  or `lockoutFallbackSeconds` (60 by default) when it names none.
- **The mode is fixed** for the component's lifetime, and the reactive gate is
  unchanged for `useStepUp()` and `useStepUp({ mode: 'reactive' })`.

## Email verification and password reset

```ts
await auth.requestEmailVerification({ email }); // anonymous
await auth.requestPasswordReset({ email }); // anonymous
await auth.confirmEmailVerification({ token });
await auth.confirmPasswordReset({ token, newPassword });

import { readLinkToken, RESET_PASSWORD_PATH } from '@webbpulse/auth';
const token = readLinkToken({ expectedPath: RESET_PASSWORD_PATH });
```

- **Pass `expectedPath`.** A single page handling both links would otherwise
  present a verification token to the reset endpoint, which the backend refuses
  as wrong-purpose.
- **`VERIFY_EMAIL_PATH` and `RESET_PASSWORD_PATH` are SPA paths, not API
  routes**, and must equal `VERIFY_LINK_PATH` and `RESET_LINK_PATH` in the
  backend's `webbpulse.identity.verification`. Nothing enforces that across the
  two repositories at build time, so both sides carry a test on the literal.
- **The request routes never say whether the address exists.** Unknown, already
  verified and just-sent all answer 200 with the same body, and
  `EmailRequestOutcome` has no `sent: false`. Render the server's copy.
- **A successful reset revokes every refresh family**, this browser's included,
  so `confirmPasswordReset` drops the client's own token. When the client held
  a session, it fires `onSessionEnded` with reason `logged-out`, as `logout`
  does, so caches seeded for that session are cleared; a signed-out reset fires
  nothing. The reset page's success branch still owns the navigation.

Refusal reasons: `invalid-link`, `password-rejected`, `rate-limited`,
`unavailable`. These return outcomes rather than throwing.

A backend on `unverified_sessions` signs a new account in before it is confirmed,
and gates routes with `require_verified_email` in `webbpulse.identity`. The client
side of that is:

```ts
const outcome = await auth.signUp({ email, password }); // adopts an issued session
if (!outcome.signedIn) showCheckYourEmail(); // also the answer for a taken address

import {
  useEmailVerificationResend,
  useEmailVerificationWatch,
} from '@webbpulse/auth/react';

useEmailVerificationWatch({
  client,
  enabled: user?.email_verified === false,
  isVerified: async () => (await fetchProfile()).email_verified === true,
});
const { send, sending, remaining } = useEmailVerificationResend({ client });
```

- **`useEmailVerificationWatch` picks up a link opened elsewhere.** It checks every
  30 seconds and on focus or visibility, skips a hidden page, and calls
  `refreshSession` once the product's profile says verified.
- **`useEmailVerificationResend` holds no copy.** It sends, guards the in-flight
  request and counts down 60 seconds after an accepted send.
- **Which routes an unconfirmed user may reach, and what they see, stay with the
  product.**

`paths`: `verifyEmail`, `verifyEmailConfirm`, `passwordReset`,
`passwordResetConfirm`.

## Sessions and the sign-in address

```ts
const { sessions } = await auth.listSessions();
await auth.revokeSession(sessions[0].id);
await auth.revokeOtherSessions(); // { ok: true, revoked: 2 }
await auth.requestEmailChange({ email: 'new@example.com' });

import { readLinkToken, VERIFY_EMAIL_CHANGE_PATH } from '@webbpulse/auth';
const token = readLinkToken({ expectedPath: VERIFY_EMAIL_CHANGE_PATH });
await auth.confirmEmailChange({ token }); // anonymous
```

- **Each session says where and how it was last used.** `lastIp` is the address
  of its latest refresh (the sign-in `ip` for older sessions), `client` names a
  non-browser product such as `claude-code` or `Standupless`, `platform` is a
  coarse operating system, and `clientId` is the OAuth client of an MCP session.
  Each is an empty string when unknown.
- **Revoking is scoped to the caller.** Another user's session id answers
  `not-found` exactly as an unknown one does, and the calling session answers
  `current-session`, since `logout()` ends that one.
- **`revokeOtherSessions` ends every session but this one** in one call to
  `POST /sessions/revoke-others` (webbpulse after 0.100.0), resolving to how
  many ended. The calling session keeps its token and cookie.
- **The change lands only on confirm.** The link goes to the new address and is
  single use. Confirming checks again that no other account holds the address,
  marks it verified, ends every other session and tells the old address.
- **`step-up-required` carries `maxAge`.** The request needs a recent sign-in.
  Step up, then call again.
- **`VERIFY_EMAIL_CHANGE_PATH` must equal `EMAIL_CHANGE_LINK_PATH`** in
  `webbpulse.identity.verification`.

Refusal reasons: `not-found`, `current-session`, `invalid-email`, `unchanged`,
`taken`, `step-up-required`, `unavailable`, `invalid-link`, `rate-limited`.

`paths`: `sessions`, `sessionsRevokeOthers`, `emailChange`, `emailChangeConfirm`.

## OAuth

Google and GitHub. Two of the five routes are browser navigations, so the
surface is not five methods of one shape.

```tsx
<a href={auth.oauthStartUrl('google', { returnTo: '/dashboard' })}>
  Sign in with Google
</a>
```

`oauthStartUrl` is a builder because the start route answers 302 to the provider
and script cannot follow a cross-origin redirect. `startOAuth` is the same URL
plus the navigation, returning void because the page is leaving.

The callback runs on the API and redirects back with the refresh cookie already
set: there is no code to exchange. One parameter says what happened.

| Parameter             | Meaning                         | What to do                            |
| --------------------- | ------------------------------- | ------------------------------------- |
| `?oauth=1`            | signed in, refresh cookie set   | `await auth.initialize()`             |
| `#mfa_ticket=<t>`     | the account has a second factor | `auth.completeTotp({ ticket, code })` |
| `?oauth_linked=1`     | a provider was attached         | reload the links list                 |
| `?oauth_error=<CODE>` | refused, or the user cancelled  | render the code                       |

The MFA ticket rides in the URL fragment from webbpulse 0.80.0, so it never
reaches a server log, a proxy or a `Referer` header; older servers put it in the
query, and both are read, fragment first. Whatever reads the callback must see
the hash: pass `location.href`, `location` or a `URL`, never `location.search`.

`useOAuthCallback` does the read, the StrictMode guard and the
`history.replaceState` cleanup in one:

```tsx
import { useOAuthCallback } from '@webbpulse/auth/react';

useOAuthCallback(async (result) => {
  switch (result.kind) {
    case 'signed-in':
      await auth.initialize();
      break;
    case 'mfa-required':
      setPendingTicket(result.ticket);
      break;
    case 'linked':
      await reloadLinks();
      break;
    case 'error':
      setBanner(describeOAuthCallbackError(result));
      break;
  }
});
```

Outside React, use `readOAuthCallback(window.location.href)`, which returns null
on an ordinary visit, then `stripOAuthParams` with `history.replaceState`, which
clears the callback query parameters and the fragment ticket, dropping a `#` left
empty. Precedence is fixed: error, ticket, link, sign-in.

```ts
const { links } = await auth.listOAuthLinks();
const started = await auth.linkOAuthProvider('github', {
  returnTo: '/settings',
});
if (started.ok) window.location.assign(started.authorizationUrl);
const removed = await auth.unlinkOAuthProvider('github');
```

- **The access token is never in the URL.** The MFA ticket is, because the
  browser is mid-navigation; it is short-lived and single use, so strip it as
  soon as it is read, which `useOAuthCallback` does.
- **`linkOAuthProvider` answers with a URL rather than redirecting**, since it
  is called over `fetch` with an `Authorization` header and a redirect would be
  followed without it.
- **`last-sign-in-method` is the one refusal with a specific remedy**: set a
  password first, then unlink. Render the server's sentence.

Refusal reasons: `already-linked`, `not-linked`, `last-sign-in-method`,
`provider-unavailable`, `rate-limited`, the last carrying `retryAfter` in
seconds. A network failure, a 500 and an unrepairable 401 throw.

`paths`: `oauthStart` (default `/api/auth/oauth`, with the provider and `/start`
or `/link` appended) and `oauthLinks`.

## Passkeys

Each ceremony is two round trips with a browser API between them.
`registerPasskey` and `signInWithPasskey` run both legs, because the challenge is
a single-use row spent by one attempt whatever the outcome; a failed attempt
starts again by calling the method again.

```ts
import {
  passkeysSupported,
  conditionalMediationAvailable,
} from '@webbpulse/auth';

await auth.registerPasskey({ name: 'MacBook Touch ID' });

const signIn = await auth.signInWithPasskey();
if (signIn.ok && signIn.kind === 'mfa-required') {
  setPendingTicket(signIn.ticket);
}

await auth.listPasskeys();
await auth.renamePasskey(credentialId, 'Work key');
await auth.deletePasskey(credentialId);
```

`passkeysSupported()` is `window.PublicKeyCredential` being present, so it is
false in Node, in a test with no DOM, and over plain HTTP.
`conditionalMediationAvailable()` is the separate capability that puts a passkey
in the autofill dropdown; a browser can have one without the other. For autofill,
check it and pass an `AbortSignal` so the ceremony can be torn down:

```ts
if (await conditionalMediationAvailable()) {
  void auth.signInWithPasskey({
    mediation: 'conditional',
    signal: controller.signal,
  });
}
```

Omit `email` for the discoverable flow; pass one when the form already collected
an address, which produces an `allowCredentials` list. `name` is trimmed, capped
at 64 characters and replaced with `Passkey` when empty.

- **Both registration legs are authorized**, so the method rejects with
  `AuthSessionEndedError` rather than opening a prompt with no session.
- **An unknown address is indistinguishable from a known one.** Any address gets
  a challenge and an empty list, so this route is not an account oracle.
- **`kind: 'mfa-required'`** means the authenticator reported no user
  verification and the account has TOTP. Finish with `completeTotp`, the same
  ticket the password path uses. A passkey that verified the user signs in
  outright.
- **`last-credential`** is a delete that would leave no password and no passkey.
  Remedy: set a password first. It applies only to the last one.
- **`rejected` is one outcome for five causes**, and `already-registered` is one
  answer whether the authenticator is enrolled here or elsewhere, so neither
  login route becomes an oracle.
- **`unavailable` covers `PASSKEYS_DISABLED` and `PASSKEY_LOGIN_DISABLED`**:
  passkeys off, or passwordless sign-in off while enrolment still works. Both
  are deployment configuration, so hide the control. `code` tells them apart.
- **`cancelled` does not come from the server.** A dismissed prompt is a
  `DOMException`, recognised by `isPasskeyCancellation`, not an error to render.
- **`unsupported` does not either.** The support probes are advisory: a browser
  can accept `conditionalMediationAvailable()` and then reject the request with
  a `NotSupportedError`, which headless Chromium does for a discoverable
  credential. That name, and every browser-side rejection of a
  `mediation: 'conditional'` ceremony, comes back as `unsupported` with
  `state.error` left null, so an autofill sign-in armed on mount needs no
  `.catch` and raises no unhandled rejection. Hide the control rather than
  render it. `isPasskeyUnsupported` recognises the name on its own.

`listPasskeys` returns the credential id, label, two timestamps, reported
transports, `aaguid`, the backup flags and whether the user was verified at
enrolment. The public key is deliberately absent.

The browser's own `parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`
and `toJSON` are used when they exist; `toCreationOptions`, `toRequestOptions`
and `credentialToJSON` are the fallback, converting exactly the fields the
specification declares as `BufferSource` and copying the rest through. Wire
shapes are py_webauthn's. `navigator.credentials` is injected through the
`webAuthn` option, which takes the whole `CredentialCreationOptions` wrapper so
a conditional sign-in can pass `mediation` and `signal`.

`paths`: `passkeyRegisterOptions`, `passkeyRegisterVerify`,
`passkeyLoginOptions`, `passkeyLoginVerify`, `passkeys`,
`stepUpPasskeyOptions`, `loginMfaPasskeyOptions`, `loginMfaPasskeyVerify`.

## Desktop session handoff

A desktop app signs in by borrowing the browser's session. It never collects a
password itself. The server side is webbpulse's `IDENTITY_DESKTOP_HANDOFF_SCHEMES`
and `/api/auth/desktop-handoff` routes. Set `desktopHandoffSchemes` on both
clients to the same per-environment list, such as `['myapp']` in production and
`['myapp-staging']` in staging. An empty list allows nothing, and a web scheme
such as `https` throws at construction.

The desktop app starts the handoff:

```ts
const pkce = await createDesktopHandoffPkce();
shell.openExternal(
  desktopHandoffLaunchUrl({
    origin: webOrigin,
    challenge: pkce.challenge,
    scheme: 'myapp',
    allowedSchemes,
  })
);
```

The web app's handoff page, `DESKTOP_HANDOFF_PAGE_PATH` (`/desktop-handoff`) by
default, hands the session over:

```ts
const outcome = await auth.handOffToDesktop();
if (outcome.ok) location.assign(outcome.callbackUrl);
```

The desktop app finishes when the OS delivers `myapp://auth/handoff?code=...`:

```ts
const result = await auth.completeDesktopHandoff({
  url,
  codeVerifier: pkce.verifier,
});
```

Keep the verifier in memory and never put it in a URL. `createDesktopHandoffVerifierStore()`
holds it for one sign-in: `take` answers it once, or null after 10 minutes. A
shell the operating system can stop while the browser is open, such as a mobile
app, passes a `storageKey` to keep it in local storage instead, and can check
`hasPending()` before redeeming a launch URL that stays the same for the life of
the process. The code lives about a
minute and is spent by any exchange attempt. A spent, expired or mismatched
code resolves to `invalid`, and the fix is to start again from the app. Mint refusals are
`scheme-not-allowed`, `invalid-request`, `not-authenticated` (send the person to
sign in first), `unavailable` and `rate-limited`. Exchange refusals are
`scheme-not-allowed`, `invalid`, `refused` (the account may not sign in, or the
request was cross-site), `unavailable` and `rate-limited`.
`readDesktopHandoffRequest` and `readDesktopHandoffCallback` are the URL readers
those methods use. `isDesktopHandoffCallback(url, allowedSchemes)` matches the
callback with or without a usable code, so a broken callback reaches the failure
path rather than the deep link router.

A sign-up, password reset or email verification can leave the handoff page and
come back through a mailed link. `createDesktopHandoffReturnStore({ storageKey })`
keeps the page's path for an hour so the web app can offer a way back: `remember`
it on the page, `read` it where the link goes, and `clear` it once the app has its
sign-in. `read` only answers paths on the handoff page, so the result is safe to
render as a link. It holds the public challenge, never a code or a verifier.

### Chrome extension handoff

A Chrome extension signs in the same way, with its redirect URI in place of a
custom scheme. Only `chrome-extension://<id>/...` and
`https://<id>.chromiumapp.org/...` (what `chrome.identity.getRedirectURL()`
returns) are accepted, and only for ids on `extensionHandoffIds`, which must match
the server's allowlist. The code travels in the redirect URI's fragment, never its
query. The routes default to `/api/auth/extension/handoff` and
`/api/auth/extension/token`; override them with `paths.extensionHandoff` and
`paths.extensionHandoffExchange`.

The extension starts the handoff and keeps the verifier and a nonce:

```ts
const pkce = await createDesktopHandoffPkce();
const redirectUri = chrome.identity.getRedirectURL();
const callback = await chrome.identity.launchWebAuthFlow({
  url: extensionHandoffLaunchUrl({
    origin: 'https://app.example.com',
    challenge: pkce.challenge,
    redirectUri,
    state,
    allowedExtensionIds: [chrome.runtime.id],
  }),
  interactive: true,
});
const result = await auth.completeExtensionHandoff({
  url: callback,
  codeVerifier: pkce.verifier,
  state,
});
```

The web app's handoff page, `EXTENSION_HANDOFF_PAGE_PATH`
(`/auth/extension-handoff`) by default, mints and hands over:

```ts
const outcome = await auth.handOffToExtension();
if (outcome.ok) location.replace(outcome.callbackUrl);
```

Outcomes and refusals are the desktop handoff's; a redirect URI off the allowlist
answers `scheme-not-allowed` before any request. `readExtensionHandoffTarget`,
`readExtensionHandoffRequest` and `readExtensionHandoffCallback` are the URL
readers. `HandoffTarget` covers both kinds, and `isHandoffTargetAllowed` and
`handoffCallbackUrl` work across them, revalidating the target so a hand-built
object cannot send a code anywhere off the allowlist.

## Errors

`getAuthErrorCode(error)` returns one of `AUTH_ERROR_CODES` or `undefined`, so a
`switch` falls through to a generic path rather than matching a string nobody
promised. `describeAuthError(error, fallback?)` gives a renderable message.

```ts
switch (getAuthErrorCode(error)) {
  case 'INVALID_CREDENTIALS':
    setFieldError('password', 'Wrong email or password.');
    break;
  case 'ACCOUNT_LOCKED':
  case 'RATE_LIMITED':
    setBanner(describeAuthError(error));
    break;
  default:
    setBanner(describeAuthError(error, 'Could not sign in.'));
}
```

`AUTH_ERROR_CODES` covers the twelve codes section 7.3 names plus the codes the
link, MFA, OAuth and passkey routes emit. One trap: `PASSKEY_NOT_RECOGNISED` is
7.3's own code, keeps its British spelling, and is a different thing from
`PASSKEY_REJECTED`, which is what the passkey routes actually emit for a ceremony
that did not verify. `EMAIL_VERIFICATION_REQUIRED` is the 403 register and
sign-in answer while the address awaits verification; under the identity
service's defaults every successful registration ends with it, so a sign-up form
treats it as "check your inbox" rather than a failure.

The refresh cannot recurse: `/api/auth/refresh` is called with retries disabled,
and the 401 retry in `@webbpulse/api-client` calls `requestOnce` at most twice,
with `skipAuthRetry` on the replay.

## Return destinations after sign-in

`safeReturnPath(value, fallback?, options?)` reads a `returnTo` parameter into
an in-app path, or `fallback` (default `/`). It accepts only a root relative
path and refuses protocol relative `//host`, any backslash, control characters,
schemes such as `javascript:`, the same tricks behind percent encoding, and
malformed encoding. `excludePaths` refuses named pathnames, such as the sign-in
page itself. `isSafeReturnPath(value, options?)` is the same check as a type
guard.

```ts
const returnTo = safeReturnPath(searchParams.get('returnTo'), '/workspaces');
```

`identityReturnUrl(value, { identityOrigin, path, pageOrigin? })` accepts an
absolute URL back to one identity route, such as the MCP authorize endpoint or
the device approval page, or returns `null`. The origin must match exactly
(an empty or root relative `identityOrigin` means the page's origin), the
pathname must equal `path`, and credentials and fragments are refused.

## The identity hand-off after a fresh sign-in

An identity route, such as the MCP authorize endpoint or the device approval
page, sends a browser to sign in with `?returnTo=` naming itself, and adds
`prompt=login` when its session is too old. `RequireGuest` with `handOffPaths`
hands a signed-in visitor straight back, but with `prompt=login` it keeps the
form up, and it still does once the fresh sign-in succeeds. The sign-in page
leaves on its own with `useIdentityHandOff` from `@webbpulse/auth/react-router`:

```tsx
const HAND_OFF = {
  handOffPaths: ['/api/auth/device'],
  identityOrigin: identityOriginFrom(API_BASE_URL),
};

function SignIn() {
  const handOff = useIdentityHandOff(HAND_OFF);
  const flow = useSignInFlow({
    onDone: () => {
      if (handOff?.reauthenticate) {
        window.location.assign(handOff.returnTo);
      }
    },
  });
  // ...
}
```

`identityHandOff(search, { handOffPaths, identityOrigin, pageOrigin? })` is the
same read outside React. Both answer `{ returnTo, reauthenticate }`, or `null`
unless `returnTo` passes `identityReturnUrl` for one of `handOffPaths`, so the
open-redirect rules are exactly the guard's. `reauthenticate` is true only for
`prompt=login` (`FRESH_LOGIN_PROMPT`). The hook is memoised on the query and the
options, so keep `handOffPaths` a stable array.

## The identity client singleton

`@webbpulse/auth/browser` builds the lazy singleton every product wraps around
`createAuthClient`, so an application's `identityClient` module is a
configuration call plus its own re-exports rather than eighty copied lines.

```ts
import { createIdentityClientSingleton } from '@webbpulse/auth/browser';

const identity = createIdentityClientSingleton({
  apiBaseUrl: () => appConfig.apiBaseUrl,
  parseUser: UserReadSchema,
});

export const getIdentityClient = identity.getClient;
export const identityOrigin = identity.identityOrigin;
export const identityUrl = identity.identityUrl;
export const CURRENT_USER_PATH = identity.currentUserPath;
export const setWebAuthnAdapterForTests = identity.setWebAuthnAdapterForTests;
export const resetIdentityClientForTests = identity.resetForTests;
```

- **`parseUser` types the client.** The default `loadUser` reads
  `currentUserPath` through it, a 204 or `null` meaning no user, and the
  embedded user is checked with it too. Without `parseUser` or a `loadUser` of
  its own the singleton is untyped.
- **The client is built on the first `getClient()`**, not at import time, so a
  module importing it does not construct a network capable object to be
  imported. The result is cached, a null included.
- **Pass `apiBaseUrl` as a thunk** when a test restubs the environment between
  cases: it is read at each build rather than once at module load, so
  `resetForTests()` then `getClient()` picks up the new value. A constant is
  fine when nothing restubs.
- **An origin that reduces to the empty string falls back to
  `location.origin`**, which is what a root relative base behind a dev proxy
  wants. `relativeAs: 'passthrough'` keeps the base instead, for a deployment
  whose identity routes are not at the root.
- **`credentials: 'include'` and a 30 second timeout** are the defaults, since
  the refresh cookie needs the first and every product chose the second.
- **`currentUserPath` defaults to `/api/users/me`** and carries the `/api`
  prefix, because the origin is stripped back to a bare one. The default
  `loadUser` reads it and unwraps `response.data ?? null`.
- **`setWebAuthnAdapterForTests` must run before the first `getClient()`**,
  since `AuthClient` fixes the adapter at construction. `resetForTests` disposes
  the cached client and clears the seam.

`identityOriginFrom` and `identityUrl` are exported from this entry too, the
same functions `@webbpulse/discovery` exports. They are carried here rather than
imported, because discovery already depends on this package and the reverse edge
would be a cycle.

## Settings panels

`@webbpulse/auth/panels` holds the state machines the identity settings pages
run, with no rendering: a product keeps its own markup, copy and layout and
destructures the state and the handlers.

```tsx
import { usePasskeyPanel } from '@webbpulse/auth/panels';

const panel = usePasskeyPanel({
  client: auth,
  messages: { removed: 'Passkey removed.' },
});

if (panel.unavailable) return null;
return panel.items?.map((key) => (
  <Row
    key={key.credentialId}
    passkey={key}
    onDelete={() => void panel.remove(key.credentialId)}
  />
));
```

Each hook loads on mount, sets `busy` for the duration of a call, records the
server's own sentence in `error` and reloads the collection after a success.
Success copy is the product's, passed as `messages`; refusal copy is always the
server's and is rendered verbatim.

`useConnectedAccountsPanel` takes the deployment's provider list, offers
`connectable` for the ones not yet attached, and leaves `busy` true through a
successful `link`, which navigates to the provider. `useTotpPanel` has no load
leg, because no route reports whether a factor is on: pass `factor` when the
user record says.

Pass `withStepUp` from `useStepUp()` to `useConnectedAccountsPanel` when the
identity service asks for a recent sign-in before an attach or a detach. A
`STEP_UP_REQUIRED` refusal then opens the product's prompt and the call
replays after `submit`; a `cancel` clears `busy` and shows no banner.

```tsx
const stepUp = useStepUp();
const panel = useConnectedAccountsPanel({
  client: auth,
  providers,
  withStepUp: stepUp.withStepUp,
});
```

`useSessionsPanel` lists the live sessions with the calling one split out as
`current` and the rest as `others`. `revoke` ends one, counting a session that
is already gone as ended, and `revokeOthers` ends every other one in a single
call. Pass `messages.revokedOthers` as a function to word the count, and
`messages.failed` for a call that never got an answer. Any confirmation step is
the product's.

`useListPanel` is the core the four are built from, exported so a product can
apply the same shape to a collection this package does not model. Its `mutate`
runs a call the panel does not model through the same busy, banner and reload
loop.

## Sign-in helpers

`usePasskeySignInSupport` answers whether to draw a passkey button and whether
to arm conditional mediation, asking the browser only after the deployment says
passwordless is on. Pass `@webbpulse/discovery`'s `passkeyLoginAvailability` as
the probe.

`usePasskeySignInButton` is the whole button above it, headless: the support
gate, the conditional ceremony and the click handler in one, returning state and
handlers only so a product keeps its own markup and copy.

```tsx
const button = usePasskeySignInButton({
  client: getIdentityClient(),
  probe: () => passkeyLoginAvailability(identityUrl(PASSKEY_AVAILABILITY_PATH)),
  email,
  onResult: (result) => {
    if (result.ok && result.kind === 'mfa-required') setTicket(result.ticket);
  },
});

if (!button.offered) return null;
return (
  <Button onClick={() => void button.signIn()} disabled={button.busy}>
    {button.busy ? 'Waiting for your passkey' : 'Sign in with a passkey'}
  </Button>
);
```

- **Conditional mediation is armed in an effect and torn down on cleanup**
  through an `AbortController`, so a ceremony does not outlive the page. A
  result arriving after the abort is dropped, since a torn-down ceremony reports
  a cancellation nobody asked for.
- **`onResult` is read through a ref**, so a handler redefined on every render
  does not restart the ceremony, and it need not be memoised. `probe` is read
  the same way.
- **A cancellation is silent** on both paths: a dismissed prompt is not a
  failure to render. Every other outcome, refusals included, reaches `onResult`.
- **A thrown ceremony goes to `onError`**, which the client reserves for a
  network failure or a server error it could not turn into an outcome. Without
  `onError`, `signIn` rejects with that error, so pass one from a click handler
  that does not await the promise, or it surfaces as an unhandled rejection.
- **`offered` is false without a client**, so a deployment that could not build
  one draws nothing rather than a button that cannot work.
- **`enabled: false` switches passkeys off** for a host that must not offer
  them, such as a desktop shell. The hook reports `offered: false`, asks the
  probe nothing, arms no conditional ceremony, and `signIn` resolves without
  starting one, so the page keeps calling it unconditionally. Turning it back on
  behaves like a fresh mount.

`useOAuthProviderLinks` turns the deployment's provider list into one link each,
with the start URL already built. Anchors, because the start route redirects to
a host that sends no CORS headers, so it must be a real navigation.

```tsx
const providers = useOAuthProviders({ identityOrigin: identityOrigin() });
const links = useOAuthProviderLinks({ client, providers, returnTo });

return links.map((link) => (
  <a key={link.id} href={link.href}>
    <ProviderIcon provider={link.id} />
    <span>Continue with {link.displayName}</span>
  </a>
));
```

An empty array is the one signal to render nothing: no client and no providers
both reduce to it. The result is memoised on the client, the list and
`returnTo`, so it is stable across an unrelated re-render.

`useEmailVerificationLink` spends a mailed verification token exactly once on
mount and reports `confirming`, `confirmed`, `missing-token`, `refused` or
`failed`, leaving every sentence to the caller. A ref guards the single-use
token against the double mount StrictMode performs in development.

## A notice dismissed until the next sign-in

`useDismissedUntilSignIn(key)` in `@webbpulse/auth/react` is the state behind a
dismissible notice, such as an "in development" banner, that should greet every
new session without returning on each page load inside one. It returns
`{ dismissed, dismiss }` and draws nothing, so each application keeps its own
markup.

```tsx
const { dismissed, dismiss } = useDismissedUntilSignIn('dev-banner');
if (dismissed) return null;
return <Banner onClose={dismiss} />;
```

- The flag lives in `sessionStorage` under `DISMISSAL_STORAGE_PREFIX` plus the
  key, so it is per tab: a reload keeps it and a new tab starts without it.
- It records whether it was made signed in or signed out, and lapses when the
  session settles on the other side. One made in a session lapses on the
  sign-out or expiry that ends it, including one found on the first settle of a
  page load, so the next sign-in shows the notice again. One made while signed
  out sticks across reloads and lapses on the next sign-in.
- Nothing lapses while the session is still unknown or during a token refresh
  on a live session, and the lapse is derived during render, so the notice never
  flashes.
- Storage that throws, as in a privacy mode or a sandboxed frame, falls back to
  memory for the page's lifetime.

## Polled queries

`useQueryAuth` is the `auth` option `usePolledQuery` takes, bound to the client
already in context:

```ts
import { useQueryAuth } from '@webbpulse/auth/react';
import { usePolledQuery } from '@webbpulse/api-client/react';

const auth = useQueryAuth();
const { data } = usePolledQuery(({ signal }) => listJobs(signal), {
  queryKey: 'jobs',
  auth,
});
```

Without it each application writes the same adapter by hand, and the one that
forgets ships a query that mounts during boot, goes out anonymous and renders a 401. The result is referentially stable for the client's lifetime, so passing it
straight into the options does not restart the poll on every render.

The hook lives here rather than in `@webbpulse/api-client` because the bridge
needs the auth client, and the client package stays free of a dependency on this
one. `usePolledQuery` keeps taking a plain `{ waitForToken }`, so a caller
outside the provider is unaffected.

### The cache is cleared when the signed-in identity changes

`usePolledQuery` keeps its cache at module level, and a sign-out navigates
without a reload, so without help a second person signing in on the same tab
would see the first person's cached reads until the next poll. `AuthProvider`
prevents that: whenever the signed-in identity changes, it calls
`clearPolledQueryCache()` and `clearSharedReads()` from `@webbpulse/api-client`
inside the client's state notification, before React renders the new identity.

- **A sign-out** (the status settling on `'anonymous'`) clears.
- **A sign-in as a different subject** clears, with or without a sign-out in
  between. The subject is the access token's `sub` claim.
- **The first sign-in of a page load** clears nothing, so a cache restored from
  persistence survives it.
- **A token refresh for the same subject**, an in-flight call and an offline
  hold that drops the token all keep the cache.

A token without a `sub` claim cannot tell two users apart, so with one only a
sign-out clears. There is no opt-out. An application that persists the cache to
IndexedDB still clears its persistence store itself on sign-out, since that
store is its own.

## `SessionManager`

Deprecated, and removed in the next major. Not the identity standard's
mechanism: it models a plain session cookie, and it is cookie only. Constructing one warns. New code should use
`AuthClient`, which models the same session plus passkeys, OAuth, TOTP and the
email flows, and reports refusals as outcomes rather than throwing.

`parseUser` is required: pass a parser for a typed user, or `(value) => value`
to keep it `unknown`. The typed React bindings come from
`createSessionContext<User, Credentials>()`; the package-level
`SessionProvider` and hooks are untyped.

## Exports

`@webbpulse/auth`

- Client: `AuthClient`, `createAuthClient`, `receiveBootData`, `TypedAuthClientOptions`,
  `TimerHandle`, and the deprecated `SessionManager`.
- Return destinations: `safeReturnPath`, `isSafeReturnPath`,
  `identityReturnUrl`.
- Errors: `AUTH_ERROR_CODES`, `AuthSessionEndedError`, `StepUpCancelledError`, `getAuthErrorCode`,
  `isAuthErrorCode`, `describeAuthError`.
- Link flows: `VERIFY_EMAIL_PATH`, `RESET_PASSWORD_PATH`, `LINK_TOKEN_PARAM`,
  `readLinkToken`, `retryAfterSeconds`, `classifyLinkError`.
- Account: `VERIFY_EMAIL_CHANGE_PATH`, `parseAccountSessions`,
  `classifyAccountError`.
- MFA: `TOTP_FACTOR`, `PASSKEY_FACTOR`, `classifyMfaError`, `classifyPasswordStepUpError`.
- Desktop handoff: `createDesktopHandoffPkce`, `desktopHandoffChallenge`,
  `desktopHandoffLaunchUrl`, `readDesktopHandoffRequest`,
  `desktopHandoffCallbackUrl`, `readDesktopHandoffCallback`,
  `normaliseHandoffScheme`, `normaliseHandoffAllowlist`,
  `isHandoffSchemeAllowed`, `isDesktopHandoffCallback`,
  `isDesktopHandoffChallenge`, `isDesktopHandoffVerifier`,
  `classifyDesktopHandoffError`, `createDesktopHandoffVerifierStore`,
  `createDesktopHandoffReturnStore`, and the `DESKTOP_HANDOFF_*` constants.
- Extension handoff: `extensionHandoffLaunchUrl`, `readExtensionHandoffTarget`,
  `readExtensionHandoffRequest`, `readExtensionHandoffCallback`,
  `normaliseExtensionId`, `normaliseExtensionAllowlist`, `isExtensionIdAllowed`,
  `isExtensionHandoffState`, `isHandoffTargetAllowed`, `handoffCallbackUrl`, and
  the `EXTENSION_HANDOFF_*` constants.
- OAuth: `GOOGLE_PROVIDER`, `GITHUB_PROVIDER`, `APPLE_PROVIDER`, `readOAuthCallback`,
  `stripOAuthParams`, `parseOAuthLinks`, `describeOAuthCallbackError`,
  `classifyOAuthError`, and the `OAUTH_*` parameter constants.
- Passkeys: `passkeysSupported`, `conditionalMediationAvailable`,
  `isPasskeyCancellation`, `isPasskeyUnsupported`, `toCreationOptions`,
  `toRequestOptions`,
  `credentialToJSON`, `base64UrlToBuffer`, `bufferToBase64Url`, `parsePasskey`,
  `parsePasskeys`, `parsePasskeyChallenge`, `classifyPasskeyError`.

Types accompany each group, including `AuthClientOptions`, `AuthState`,
`AuthStatus`, `AuthErrorCode`, `AuthPaths`, `LoginOutcome`, `SignUpOutcome`,
`MfaChallenge`,
`PasswordCredentials`, `WebAuthnAdapter` and the outcome unions for every flow.

`@webbpulse/auth/react`

`AuthProvider`, `createAuthContext`, `useAuth`, `useAuthClient`, `useAuthState`, `useSessionEnded`,
`useOAuthCallback`, `usePasskeySignInSupport`, `usePasskeySignInButton`,
`useOAuthProviderLinks`, `useEmailVerificationLink`,
`useEmailVerificationWatch`, `useEmailVerificationResend`, `useQueryAuth`,
`useDismissedUntilSignIn`, `useSignInFlow`, `useStepUp`, `useStepUpDialog`,
`DISMISSAL_STORAGE_PREFIX`,
`EMAIL_VERIFICATION_WATCH_INTERVAL_MS`,
`EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS`, and the
deprecated `SessionProvider`, `createSessionContext`, `useSession`,
`useSessionState`, `useSessionManager`, with `AuthProviderProps`,
`UseAuthResult`, `TypedAuth`, `TypedSession`, `AnyAuthClient`,
`PasskeySignInSupport`, `PasskeySignInSupportOptions`, `PasskeySignInButton`,
`PasskeySignInButtonOptions`, `OAuthProviderLink`, `OAuthProviderLinksOptions`,
`EmailVerificationLinkState`, `EmailVerificationLinkOptions`,
`EmailVerificationWatchOptions`, `EmailVerificationResendOptions`,
`EmailVerificationResend`, `QueryAuth`,
`DismissedUntilSignIn`, `StepUpGate`, `StepUpMethod`, `StepUpFailure`,
`ProactiveStepUp`, `ProactiveStepUpOptions`, `ProactiveStepUpStage`,
`ReactiveStepUpOptions`, `StepUpDialogState`, `StepUpDialogOptions`,
`StepUpFactor`, `SignInFlow`, `SignInFlowOptions`, `SignInStage`,
`SecondFactor`, `SecondFactorChallenge`,
`SessionProviderProps`, `UseSessionResult`, `AnySessionManager` and
`OAuthCallbackHandler`.

`@webbpulse/auth/react-router`

`RequireAuth`, `RequireGuest`, `useRequireAuth`, `useRequireGuest`,
`resolveReturnPath`, `identityHandOff`, `useIdentityHandOff`, `RETURN_TO_PARAM`
and `FRESH_LOGIN_PROMPT`, with `GuardDecision`, `IdentityHandOff`,
`IdentityHandOffOptions`, `ReturnCarrier`, `ReturnLocation`, `ReturnState` and
the options and props types for each guard.

`@webbpulse/auth/browser`

`createIdentityClientSingleton`, `identityOriginFrom`, `identityUrl` and
`DEFAULT_CURRENT_USER_PATH`, with `IdentityClientSingleton`,
`IdentityClientSingletonOptions`, `TypedIdentityClientSingletonOptions`,
`RelativeOriginMode` and `ConfigValue`.

`@webbpulse/auth/testing`

`createStubAuthClient`, `createAuthWrapper`, `stubAuthState`, `StubAuthClient`
and `STUB_ACCESS_TOKEN`, with `StubAuthSession`, `AuthWrapper` and
`AuthWrapperOptions`. The fetch-driven helpers: `stubAuthClient`,
`signedInAuthClient`, `stubAccessToken`, `stubAuthenticator`, `mockFetch`, `jsonResponse`,
`tokenResponse`, `unauthorizedResponse`, `errorResponse`, `STUB_API_BASE_URL`
and `STUB_REQUEST_ID`, with `StubAuthClientOptions`, `StubAuthenticator`,
`MockFetch`, `MockFetchOptions`, `RecordedRequest`, `RouteAnswer`,
`RouteResponse`, `RouteTable`, `RouteKey`, `HttpMethod` and
`UnroutedBehavior`.

`@webbpulse/auth/panels`

`usePasskeyPanel`, `useConnectedAccountsPanel`, `useTotpPanel`,
`useSessionsPanel`, `useListPanel`, `PANEL_OK` and `PANEL_CANCELLED`, with
`ListPanel`, `PanelState`, `PanelOutcome`, `PanelMessages`, `ListPanelConfig`,
`PasskeyPanel`, `ConnectedAccountsPanel`, `ProviderOption`, `TotpPanel`,
`TotpStep`, `TotpPrompt`, `FactorState`, `SessionsPanel` and the options and
messages types for each.
