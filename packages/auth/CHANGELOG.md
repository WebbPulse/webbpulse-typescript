# @webbpulse/auth

## 0.47.0

### Minor Changes

- 2c66d46: Keep the session when the refresh endpoint answers 429 or 503. The refresh runs again after `Retry-After`, no other refresh is sent meanwhile, and a held token is still dropped at its expiry. On a page load the status stays `loading` for the whole wait, and the new `retryAt` in the auth state says when the next try runs. That wait can last up to an hour, so an application that shows a spinner or hides its sign-in page while `loading` needs a view for `retryAt` that offers a way to sign in. Signing in by hand ends the wait. A 401 ends the session as before. Code that builds an `AuthState` by hand needs the new `retryAt: null` field. A product needs webbpulse-python 0.265.0 or later running in production before it takes this version.
- 2c66d46: `AuthClient.logout()` resolves to `confirmed`, `partial` or `unconfirmed`, and the auth state has a new `signOutUnconfirmed` field, so an application can say when the server has not confirmed a sign-out. An unconfirmed sign-out is finished on the next page load, for this device's session only even after `logout({ everywhere: true })`, and repeated from the same page only when the server answers 503 with `SIGN_OUT_INCOMPLETE`. No refresh is sent after a sign-out until someone signs in or the page reloads. Code that builds an `AuthState` by hand needs the new `signOutUnconfirmed: false` field, and a subclass that overrides `logout` must return the outcome. `SessionManager` is unchanged.

## 0.46.0

### Minor Changes

- e6fb98c: **Breaking:** every access token must be a JWT with a non-empty string `sub`. A sign-in or page load answered with a token that names no account is refused: the client is signed out with the new reason `account-unknown`. Before upgrading, confirm that your backend's tokens carry `sub`, and replace made-up tokens such as `'token'` in tests with the new `stubAccessToken()` from `@webbpulse/auth/testing`.
  
  Keep an auth client tied to one account. A refresh that answers with a different account's token ends the session with the new reason `account-changed` in every tab tied to the earlier account, and the token is not used. `AuthClient.getAccountId()` names the account. An API client given that auth client rejects a request with `AccountChangedError` instead of sending, retrying or replaying it after the account it was sent under has changed, and no longer calls `onUnauthorized` for it. A step-up answered after its session ended is dropped. Applications should clear their data and reload when `onSessionEnded` reports `account-changed`. Take both packages together.

## 0.45.2

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.45.1

### Patch Changes

- 74eab9b: A signed-in `confirmPasswordReset` now fires `onSessionEnded` with reason `logged-out`, as `logout` does, so products clear the caches `onBoot` seeded for the revoked session. A signed-out reset still fires nothing (PLAT-812).

## 0.45.0

### Minor Changes

- dbeb0ee: The startup refresh honours an embedded `user`, skipping `loadUser` when `parseUser` accepts it, and a new `bootData` option built by `receiveBootData({ parse, onBoot, onError })` hands a token response's schema-validated `boot` field to the product on the startup refresh, login, MFA completion, sign-up and handoff exchange.

## 0.44.0

### Minor Changes

- a0fd94c: `@webbpulse/api-client` is now a peer dependency of `@webbpulse/auth`, `@webbpulse/billing` and `@webbpulse/tenancy`, accepted from 0.27.0 up to the next major (`>=0.27.0 <1`), and `@webbpulse/tenancy` is a peer of `@webbpulse/billing` from 0.2.5 (`>=0.2.5 <1`). Install them alongside: `npm install @webbpulse/auth @webbpulse/api-client`. As regular dependencies with a 0.x caret, a product that bumped api-client past the minor these packages were built with got a second, nested api-client with its own error classes and React context, which broke `instanceof` checks and `AuthProvider`. With peers the app's single copy is used, and an api-client minor no longer forces a matching bump of auth, billing and tenancy. A product that did not already list `@webbpulse/api-client` (or, for billing, `@webbpulse/tenancy`) in its own dependencies must add it.

## 0.43.3

### Patch Changes

- Updated dependencies [4b97642]
  - @webbpulse/api-client@0.34.0

## 0.43.2

### Patch Changes

- ea3d32d: A TOTP or recovery-code call that fails on the network or times out now resolves to `request-failed` with "Could not reach the server. Check your connection and try again." instead of the api-client's message, which named the URL. `useTotpPanel` accepts `messages.requestFailed` to replace that sentence.
- Updated dependencies [738a928]
  - @webbpulse/api-client@0.33.0

## 0.43.1

### Patch Changes

- Updated dependencies [cd73538]
  - @webbpulse/api-client@0.32.0

## 0.43.0

### Minor Changes

- 9c78ae7: Add `MfaRequestFailed`, a `request-failed` member of `TotpEnrolmentOutcome`, `TotpActivationOutcome`, `TotpDisableOutcome` and `RecoveryCodesOutcome`, carrying the error as `error: ApiError | Error`, plus the `classifyMfaRequestFailure` helper. Callers narrow on `outcome.reason === 'request-failed'` instead of catching and casting.
  
  Behaviour change: `enrolTotp`, `activateTotp`, `disableTotp` and `regenerateRecoveryCodes` now resolve to `request-failed` on a network error, a timeout or an unmodelled non-401 error such as a 500, where they used to throw, and no longer park that error in `state.error`. A 401, including a step-up challenge, and an ended session still throw. `stepUp` is unchanged. A consumer with an exhaustive `switch` on `reason` must handle the new member, and `useTotpPanel` now shows the failure in `error` instead of rejecting.

### Patch Changes

- Updated dependencies [0dbb1e9]
  - @webbpulse/api-client@0.31.0

## 0.42.1

### Patch Changes

- Updated dependencies [fbd1d17]
  - @webbpulse/api-client@0.30.0

## 0.42.0

### Minor Changes

- c8988e0: `usePasskeySignInButton` takes `enabled`, defaulting to true. Pass false on a host that must not offer passkeys, such as a desktop shell: the hook reports `offered: false`, asks the probe nothing, never arms conditional mediation, and `signIn` resolves without starting a ceremony. Turning it back on behaves like a fresh mount.

## 0.41.0

### Minor Changes

- 2151132: `@webbpulse/auth/testing` adds fetch-driven helpers, so products can drop their
  hand-rolled copies: `stubAuthClient` (a real `AuthClient` over a stubbed
  `fetch`, typed by user), `signedInAuthClient`, `stubAuthenticator` (a WebAuthn
  adapter recording its calls in `createCalls` and `getCalls`), `mockFetch` (a
  route-table `fetch` that records every request and fails clearly on an unknown
  route), and the `jsonResponse`, `tokenResponse`, `unauthorizedResponse` and
  `errorResponse` builders. `createAuthWrapper` takes an `initializeOnMount`
  option for a fetch-driven client. The entry still imports no test runner,
  testing library or router.

## 0.40.2

### Patch Changes

- Updated dependencies [20b6afd]
  - @webbpulse/api-client@0.29.0

## 0.40.1

### Patch Changes

- Updated dependencies [855e007]
- Updated dependencies [9144512]
- Updated dependencies [a21b7cd]
  - @webbpulse/api-client@0.28.0

## 0.40.0

### Minor Changes

- 280216e: `EMAIL_VERIFICATION_REQUIRED` joins `AUTH_ERROR_CODES`, so `getAuthErrorCode` names the identity service's 403 on register and sign-in while an address awaits verification instead of returning `undefined` (PLAT-580).

## 0.39.0

### Minor Changes

- d78ed13: `AuthProvider` now clears `@webbpulse/api-client`'s polled query cache and shared reads whenever the signed-in identity changes: on a sign-out, and on a sign-in as a different subject (the access token's `sub` claim). It clears inside the client's state notification, before the new identity renders, so a second person signing in on the same tab never sees the first person's cached data. The first sign-in of a page load, a token refresh for the same subject and an offline hold clear nothing, so a persisted cache keeps working. Applications that clear the cache by hand on sign-out can drop that call; keeping it is harmless.

## 0.38.0

### Minor Changes

- 1098d2f: Add `identityHandOff` and `useIdentityHandOff` to `@webbpulse/auth/react-router`. They read the identity hand-off a sign-in URL carries, `?returnTo=` on an allowed identity path plus `prompt=login`, under the same open-redirect rules as `RequireGuest`, so a sign-in page can send the browser back after a fresh sign-in without its own copy of the parsing. `useRequireGuest` now reads the hand-off through the same function, with no change in behaviour.

## 0.37.0

### Minor Changes

- f027cb1: Add the `@webbpulse/auth/testing` entry point. `createStubAuthClient(session)` returns a real `AuthClient` fixed signed in with a user, signed out or loading, which `AuthProvider` and the `@webbpulse/auth/react-router` guards read with no module mock, and `createAuthWrapper(client)` renders it in a provider without the silent refresh. Nothing in it imports a test runner.

## 0.36.0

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

### Patch Changes

- Updated dependencies [8d690a8]
  - @webbpulse/api-client@0.27.0

## 0.35.1

### Patch Changes

- e0d73d4: Narrow the remaining type assertions behind type guards and typed response bodies, and drop the line-scoped lint disables that covered them. Behaviour is unchanged for valid input. The classify\*Error helpers lose their unused second type parameter.
- Updated dependencies [e0d73d4]
  - @webbpulse/api-client@0.26.2

## 0.35.0

### Minor Changes

- df7eeee: Add `useStepUpDialog` to `@webbpulse/auth/react`: the headless state of a step-up dialog around a `useStepUp()` gate. It holds the selected typed factor, remembered in `localStorage` when given a `rememberFactorKey`, the last failure as an `AuthErrorCode` and a message, and the lockout after a `rate-limited` refusal as `lockedUntil`.

## 0.34.0

### Minor Changes

- 41673ed: Add `@webbpulse/auth/react-router`: `RequireAuth` and `RequireGuest` route guards with their hooks, carrying a deep link through sign-in by `state.from` or `?returnTo=`, rejecting off-origin return paths, and handing signed-in visitors off to an absolute URL.
- a550f3d: Add `useSignInFlow` to `@webbpulse/auth/react`: a headless state machine for password sign-in followed by any TOTP, recovery-code or passkey second factor, restarting on an expired ticket and reporting failures as `AuthErrorCode`s.

## 0.33.1

### Patch Changes

- 1b7b097: Replace type assertions with narrowing and complete the TSDoc on every function, to pass the stricter `@webbpulse/eslint-config` rules. There is no behaviour change.
- Updated dependencies [1b7b097]
  - @webbpulse/api-client@0.26.1

## 0.33.0

### Minor Changes

- 36e0028: Add a Chrome extension target to the desktop handoff. `extensionHandoffIds` on `createAuthClient` allowlists extension ids, and `mintExtensionHandoff`, `handOffToExtension`, `exchangeExtensionHandoff` and `completeExtensionHandoff` run the PKCE-bound handoff against `chrome-extension://<id>/` and `https://<id>.chromiumapp.org/` redirect URIs, delivering the code in the fragment. `HandoffTarget`, `isHandoffTargetAllowed` and `handoffCallbackUrl` cover app-scheme and extension targets alike.

### Patch Changes

- Updated dependencies [510a5da]
  - @webbpulse/api-client@0.26.0

## 0.32.2

### Patch Changes

- Updated dependencies [93193f0]
  - @webbpulse/api-client@0.25.0

## 0.32.1

### Patch Changes

- Updated dependencies [bfa4152]
  - @webbpulse/api-client@0.24.0

## 0.32.0

### Minor Changes

- 397fb61: Add the client side of sessions for unverified accounts (PLAT-106). `AuthClient.signUp` registers and adopts an issued session, `AuthClient.refreshSession` (also on `useAuth`) rotates the token before re-reading the user so a changed claim reaches the token, and `useEmailVerificationWatch` and `useEmailVerificationResend` in `@webbpulse/auth/react` cover noticing a link opened elsewhere and a resend with a cooldown. `register` and `reloadUser` are unchanged.

## 0.31.0

### Minor Changes

- 0bd6c6e: Adds `APPLE_PROVIDER` for Sign in with Apple (PLAT-107), the server provider added in `webbpulse` 0.111.0. Every OAuth method already takes a plain string provider, so nothing else changes. `providerLabel` in `@webbpulse/discovery` already renders it as `Apple`.
- b9907ac: Hold desktop handoff state across a browser sign-in (PLAT-105). `createDesktopHandoffVerifierStore` is a single-use, expiring holder for the app side's PKCE verifier, in memory by default or in local storage with a `storageKey` for a shell the operating system can stop. `createDesktopHandoffReturnStore` keeps the handoff page's request across a mailed link and only answers paths on that page. `isDesktopHandoffCallback` matches a callback with or without a usable code.

## 0.30.0

### Minor Changes

- 9134433: Probe before marking offline (PLAT-100). The shared reachability signal now probes the API on a network failure, backing off from 1s doubling to 30s, and reads offline only after a 15s grace period or at once when `navigator.onLine` is false. Focus, visibility and the browser `online` event re-probe. New `configureReachability({ graceMs, probeBaseMs, probeMaxMs, probe })`, `probeReachabilityNow`, `subscribeToNetworkRecovery` and the client option `probePath` (default `'/'`, null for none). `{ graceMs: 0, probe: false }` restores the old behaviour. The auth client retries a refresh that failed at the network layer on its own with backoff (`refreshRetryBaseMs`, default 1000, and `refreshRetryMaxMs`, default 30000), and at once when the network answers again, stopping on success, sign-out, dispose or a non-network failure.

### Patch Changes

- Updated dependencies [9134433]
  - @webbpulse/api-client@0.23.0

## 0.29.0

### Minor Changes

- 5b8563a: `useConnectedAccountsPanel` from `@webbpulse/auth/panels` takes an optional `withStepUp` (PLAT-99), shaped like `StepUpGate['withStepUp']` from `useStepUp()`. `link` and `unlink` run through it, so a `STEP_UP_REQUIRED` refusal opens the step-up prompt and the call replays after the person re-authenticates. A `StepUpCancelledError` from the wrapped call settles as a cancellation: `busy` clears, no error banner shows, and nothing rejects. Without the option the panel calls the client directly as before.

## 0.28.0

### Minor Changes

- 12df5af: `useStepUp({ mode: 'proactive' })` from `@webbpulse/auth/react` asks for a fresh proof of identity before a sensitive call, with no `STEP_UP_REQUIRED` refusal parked (PLAT-98). `prove(method)` runs the step-up and resolves true once proven. A passkey that cannot be used moves `stage` to `code` instead of failing, `skip()` marks an account with no second factor done, `reset()` starts over, and a `rate-limited` code or password sets `locked` with the wait in `lockedFor`. `useStepUp()` keeps the reactive gate unchanged. New types `ProactiveStepUp`, `ProactiveStepUpOptions`, `ProactiveStepUpStage` and `ReactiveStepUpOptions`.

## 0.27.0

### Minor Changes

- eb7ff23: Keep the session through a refresh that fails at the network layer: the user and status stay, the token is dropped at its expiry, and the refresh runs again when the connection returns. A startup refresh that failed offline runs again on reconnect (PLAT-93).

### Patch Changes

- Updated dependencies [eb7ff23]
  - @webbpulse/api-client@0.22.0

## 0.26.1

### Patch Changes

- Updated dependencies [bd5e643]
  - @webbpulse/api-client@0.21.0

## 0.26.0

### Minor Changes

- 0619719: `AccountSession` gains an optional `browser`, the coarse browser family webbpulse's `GET /sessions` now reports, such as `Chrome`, `Safari` or `Edge`, never a version (PLAT-83). `parseAccountSessions` reads it, and it is an empty string for a non-browser client or a server that predates the field.
- 2908e6f: `AuthClient.revokeOtherSessions()` calls webbpulse's new `POST /sessions/revoke-others` and resolves to `{ ok: true, revoked }`, with the path configurable as `paths.sessionsRevokeOthers` (PLAT-82). `useAuth` exposes it too. `@webbpulse/auth/panels` gains `useSessionsPanel`, a headless sessions panel that lists `AccountSession`s with the calling one split out as `current`, ends one with `revoke` and every other one with `revokeOthers`, and `ListPanel` gains `mutate` for a call the panel does not model.

## 0.25.0

### Minor Changes

- 0248ffd: `AccountSession` gains `lastIp`, `client`, `platform` and `clientId`, read from the `last_ip`, `client`, `platform` and `client_id` fields that webbpulse 0.99.0's `GET /sessions` adds (PLAT-79). `lastIp` falls back to `ip` when the body has none, and the other three are empty strings when unknown.

## 0.24.0

### Minor Changes

- 42c230f: Session list and sign-in address change, the client side of webbpulse 0.95.0's `/sessions` and `/email/change` routes (STUP-293). `AuthClient.listSessions()` lists the signed-in user's live sessions as `AccountSession` values with the calling one marked `current`. `revokeSession(id)` ends another one and resolves `not-found` or `current-session` rather than throwing. `requestEmailChange({ email })` mails a link to the new address and resolves `invalid-email`, `unchanged`, `taken`, `step-up-required` (with `maxAge`), `unavailable` or `rate-limited`. `confirmEmailChange({ token })` spends that link from the `VERIFY_EMAIL_CHANGE_PATH` landing page. All four are also on `useAuth()`. New `AuthPaths` entries are `sessions`, `emailChange` and `emailChangeConfirm`. `SESSION_NOT_FOUND`, `CURRENT_SESSION`, `INVALID_EMAIL`, `EMAIL_UNCHANGED`, `EMAIL_TAKEN` and `EMAIL_CHANGE_UNSUPPORTED` join `AUTH_ERROR_CODES`.

## 0.23.2

### Patch Changes

- Updated dependencies [cd02cad]
  - @webbpulse/api-client@0.20.0

## 0.23.1

### Patch Changes

- Updated dependencies [24b06e3]
  - @webbpulse/api-client@0.19.0

## 0.23.0

### Minor Changes

- 534f1c0: Browser to desktop session handoff, the client side of webbpulse's `/desktop-handoff` routes. The desktop app calls `createDesktopHandoffPkce()` and opens `desktopHandoffLaunchUrl(...)` in the system browser. The handoff page calls `AuthClient.handOffToDesktop()` (or `mintDesktopHandoff({ codeChallenge, scheme })`) and opens the returned `callbackUrl`, `<scheme>://auth/handoff?code=...`. The app then calls `completeDesktopHandoff({ url, codeVerifier })` (or `exchangeDesktopHandoff({ code, codeVerifier, scheme })`), which adopts the session as a sign-in would. Both sides refuse a scheme off the new `desktopHandoffSchemes` option, which is empty by default and throws on a web scheme. Both resolve to outcome unions rather than throwing. New `AuthPaths` entries `desktopHandoff` and `desktopHandoffExchange`. `HANDOFF_SCHEME_NOT_ALLOWED`, `HANDOFF_INVALID_REQUEST`, `HANDOFF_INVALID` and `HANDOFF_DISABLED` join `AUTH_ERROR_CODES`.

## 0.22.0

### Minor Changes

- b843a48: Answer a login MFA challenge with a passkey. `AuthClient.completeMfaWithPasskey({ ticket })`, also on `useAuth()`, runs the options leg with the MFA ticket, the WebAuthn ceremony and the verify leg, then stores the session exactly as `completeTotp` does. It resolves to a `PasskeyMfaOutcome` rather than throwing for `rejected`, `ticket-invalid`, `unavailable`, `no-passkeys`, `rate-limited`, `cancelled` and `unsupported`. New `PasskeyPaths` entries `loginMfaPasskeyOptions` and `loginMfaPasskeyVerify` default to `/api/auth/login/mfa/passkey/options` and `/api/auth/login/mfa/passkey/verify`. `PASSKEY_FACTOR` (`'passkey'`) sits beside `TOTP_FACTOR` for reading `factors`, and `PASSKEY_FACTOR_DISABLED` joins `AUTH_ERROR_CODES`.

## 0.21.0

### Minor Changes

- 070475e: Hoists frontend helpers the products each carried a copy of. `@webbpulse/auth` adds `safeReturnPath` and `isSafeReturnPath`, which accept only a root relative path and refuse `//host`, backslashes, control characters, schemes and percent-encoded variants of them, and `identityReturnUrl`, which accepts an absolute URL back to one exact identity route on the identity origin. `@webbpulse/api-client` adds `getErrorCode(error: unknown)`, the envelope `error_code` or `undefined`. `@webbpulse/config` adds the `loadAppConfig` options `apiBaseUrlAliases`, further variable names read when `VITE_API_BASE_URL` is blank, and `assumeHttps`, which gives a bare host an `https://` scheme. All additive; existing calls behave as before.

### Patch Changes

- Updated dependencies [070475e]
  - @webbpulse/api-client@0.18.0

## 0.20.0

### Minor Changes

- 4f285e6: `readOAuthCallback` reads the OAuth MFA ticket from the URL fragment (`#mfa_ticket=<t>`, where webbpulse 0.80.0 puts it) and falls back to the query for older servers. `stripOAuthParams` also removes the fragment ticket, keeping other fragment content and dropping an empty `#`. Both now accept a `URL` or `Location` as well as an href string (new `OAuthCallbackHref` type). Callers must pass something that includes the hash, such as `location.href`, never `location.search`; `useOAuthCallback` already does.

## 0.19.3

### Patch Changes

- 849e059: MFA route `rate-limited` outcomes read `retryAfter` from the `Retry-After` header first, then the body. A second-factor lockout (`TOO_MANY_ATTEMPTS`) sends only the header, so `stepUp({ code })`, `disableTotp` and `regenerateRecoveryCodes` used to report no wait.

## 0.19.2

### Patch Changes

- Updated dependencies [59d361a]
  - @webbpulse/api-client@0.17.0

## 0.19.1

### Patch Changes

- f534c80: `usePasskeySignInButton` aborts the armed autofill (conditional mediation) request before a click starts its own ceremony, and arms it again afterwards unless the click signed the person in. A browser refuses a second WebAuthn request while one is pending, so in Chromium the button failed with "A request is already pending" on every page that armed autofill.

## 0.19.0

### Minor Changes

- 0087075: `OAuthLink` gains an optional `login`, the provider username (the GitHub login) that `GET /oauth/links` returns from webbpulse 0.65, so a connected accounts section can show `@octocat` rather than only the provider email. `parseOAuthLinks` sets it only when the server sent a non-empty string.

## 0.18.0

### Minor Changes

- 287618c: Step-up gate. `@webbpulse/api-client` classifies a 401 carrying `STEP_UP_REQUIRED` (or `WWW-Authenticate: Bearer error="insufficient_user_authentication"`) as a `StepUpRequiredError` with `maxAge`, which skips the refresh and replay and does not call `onUnauthorized`; adds `isStepUpRequired`, `apiErrorFromResponse` and `STEP_UP_REQUIRED_ERROR_CODE`, the `skipUnauthorizedHandling` request option, which reads a 401 as a refusal with no refresh, replay or `onUnauthorized`, and `reset()` on `useMutationWithRefetch`. `@webbpulse/auth` sends every step-up with `skipUnauthorizedHandling`, so a wrong password or code never signs the person out, and adds `stepUp({ password })`, `authTime()` and `isRecentlyAuthenticated(maxAgeSeconds)` (also on `useAuth`), `StepUpCancelledError` and `classifyPasswordStepUpError`, and the headless `useStepUp` hook in `@webbpulse/auth/react` with `withStepUp`, `submit`, `cancel`, `open`, `maxAge`, `pending` and `error`.

### Patch Changes

- Updated dependencies [287618c]
  - @webbpulse/api-client@0.16.0

## 0.17.0

### Minor Changes

- dcee5eb: `@webbpulse/auth/react` gains `useDismissedUntilSignIn(key)`, the state behind a
  dismissible notice such as an "in development" banner that should greet every
  new session. It returns `{ dismissed, dismiss }` and draws nothing. The flag lives
  in `sessionStorage` under `DISMISSAL_STORAGE_PREFIX` plus the key, so it is per
  tab. It records whether it was made signed in or signed out and lapses when the
  session settles on the other side: a dismissal made in a session lapses on the
  sign-out or expiry that ends it, so the next sign-in shows the notice again, and
  one made while signed out survives reloads and lapses on the next sign-in.
  Nothing lapses while the session is unknown or during a token refresh. Storage
  that throws falls back to memory for the page's lifetime.

## 0.16.1

### Patch Changes

- Updated dependencies [50006ac]
  - @webbpulse/api-client@0.15.0

## 0.16.0

### Minor Changes

- 6ebf85f: Model an unsupported passkey ceremony, and add a passkey step-up.

  A browser that accepts the support probes and then refuses
  `navigator.credentials.get` no longer escapes as an unhandled rejection. A
  `DOMException` named `NotSupportedError`, which headless Chromium raises for a
  discoverable credential, and every browser-side rejection of a
  `mediation: 'conditional'` ceremony now settle as a new `unsupported` refusal,
  leaving `state.error` null. An autofill sign-in armed on mount needs no
  `.catch`. `cancelled` is unchanged, and registration models `unsupported` too.

  `stepUpWithPasskey` gates a sensitive action on a passkey rather than a typed
  code: an options leg scoped to the signed-in caller at
  `stepUpPasskeyOptions`, then the ordinary step-up route for the assertion,
  adopting the fresher token exactly as `stepUp` does. An account with no passkey
  answers the new `no-passkeys` refusal. `stepUp` and `stepUpWithPasskey` are now
  exposed on `useAuth`.

## 0.15.0

### Minor Changes

- 6375ebe: Share the identity client singleton and the sign-in controls' behaviour.

  `@webbpulse/auth/browser` is a new entry point holding
  `createIdentityClientSingleton`, the lazy `createAuthClient` build every product
  had copied: the origin derivation, the `credentials: 'include'` and 30 second
  client options, the current-user load, and the `setWebAuthnAdapterForTests` and
  `resetForTests` seams. `apiBaseUrl` takes a thunk so a test that restubs the
  environment and resets gets a client built from the new value.
  `identityOriginFrom` and `identityUrl` ship from the same entry, carried rather
  than imported because `@webbpulse/discovery` already depends on this package.

  `@webbpulse/auth/react` gains two headless hooks matching the `/panels`
  precedent. `usePasskeySignInButton` is the support gate, the aborted conditional
  ceremony and the click handler in one, and `useOAuthProviderLinks` turns a
  provider list into built start URLs. Both return state and handlers only, so a
  product keeps its own markup, classes and copy.

## 0.14.1

### Patch Changes

- Updated dependencies [2950ea3]
  - @webbpulse/api-client@0.14.0

## 0.14.0

### Minor Changes

- 4ba9525: Add `useQueryAuth` to `@webbpulse/auth/react`, the `auth` option for
  `usePolledQuery` bound to the client already in context, so an application does
  not hand-roll the adapter and cannot ship a query that boots anonymous.

## 0.13.0

- Lockstep version bump. No change to this package beyond the `@webbpulse/api-client` dependency moving to 0.13.0.

## 0.12.1

- Lockstep version bump. No change to this package.

## 0.12.0

### Minor Changes

- Step the toolchain to TypeScript 6.0, the bridge release before 7. `base.json`
  now states `isolatedModules` explicitly, declarations are emitted by `tsc`
  rather than tsup, and the `typescript-eslint` floor moves to 8.70.0. Emitted
  JavaScript is unchanged.

### Patch Changes

- Updated dependencies
  - @webbpulse/api-client@0.12.0

One line per released version. Packages version in lockstep, so a version that changed nothing here says so. Full detail is in the git history.

## 0.11.0

- New `./panels` entry point: `usePasskeyPanel`, `useConnectedAccountsPanel`, `useTotpPanel` and the `useListPanel` core, headless state machines for the identity settings panels. `./react` gains `usePasskeySignInSupport` and `useEmailVerificationLink`. `SessionManager` and its React bindings are deprecated and will be removed in the next major.

## 0.10.7

- `AuthClient.waitForToken` awaits the first refresh of the page load, and the api-client awaits it before a request, so a domain call made during boot carries the restored session instead of going out anonymous.

## 0.10.6

- `loadUser` now receives a client that sends the session access token, so a `loadUser` hook pointed at a route behind the gateway JWT authorizer resolves instead of taking a 401.

## 0.10.5

- `isAuthenticated` stays true while a session call is in flight on an already authenticated session, so a guard can redirect on `!isAuthenticated` without ejecting a signed in user. `SessionState` gains `hadUser`.

## 0.10.4

- `isLoading` from `useAuth` and `useSession` means the session has never settled, and `isBusy` is the new flag for a call in flight.

## 0.10.3

- Lockstep version bump. No change to this package.

## 0.10.2

- Lockstep version bump. No change to this package.

## 0.10.1

- `useAuth` binds each client method on first read rather than eagerly, so a test double needs only the methods the component under test calls.

## 0.10.0

- `AuthState` gains `sessionEnded` and the React entry gains `useSessionEnded` and an `onSessionEnded` prop on `AuthProvider`.

## 0.9.0

- Add `useOAuthCallback` to the `./react` entry point.

## 0.8.0

- WebAuthn passkey enrolment, sign-in and management.

## 0.7.0

- OAuth sign-in, linking and unlinking.

## 0.6.0

- TOTP enrolment, recovery codes and step-up.

## 0.5.0

- Email verification and password reset flows.

## 0.4.0

- Implement the frontend contract of the unified identity standard, sections 7.1 to 7.3: `AuthClient`, the in-memory access token and the React bindings.

## 0.3.0

- Lockstep version bump. No change to this package.

## 0.2.0

- First release of the shared packages.
