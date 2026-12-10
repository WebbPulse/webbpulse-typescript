---
'@webbpulse/api-client': minor
'@webbpulse/auth': minor
'@webbpulse/billing': patch
'@webbpulse/tenancy': patch
---

Validate responses at the boundary instead of asserting their type.

`@webbpulse/api-client`: `request`, the verb helpers, the envelope client and `usePolledQuery` take an optional `parse`, a function `(value: unknown) => T` or any object with a `parse` method, so a zod or valibot schema fits without a dependency. With a parser the result is typed by it and a rejected value throws `ApiResponseValidationError` (url, method, status, requestId, the parser's error as `cause`, and a message with no response body). Without one the result is `unknown`. Adds `nullableParser`, `parseResponse` and `isResponseValidationError`.

`@webbpulse/auth`: `createAuthClient<User>` and `createIdentityClientSingleton<User>` need `parseUser` or `loadUser`; the untyped forms keep working with the user as `unknown`. `createAuthContext<User>()` and `createSessionContext<User, Credentials>()` return typed providers and hooks; the package-level hooks are untyped and take no type argument. `SessionManager` requires `parseUser`. Injected timers use `TimerHandle`, `ReturnType<typeof setTimeout>`.

Migration:

- `client.get<T>(path)` becomes `client.get(path, { parse: TSchema })`, or drop the type argument and narrow the `unknown`. The same goes for `post`, `put`, `patch`, `delete`, `request`, the envelope client and `usePolledQuery(fetcher, { parse })`.
- `createIdentityClientSingleton<User>({ apiBaseUrl })` becomes `createIdentityClientSingleton({ apiBaseUrl, parseUser: UserSchema })`.
- `createAuthClient<User>({ ... })` adds `parseUser: UserSchema`. A client with `loadUser` and no `parseUser` now ignores the user embedded in a token response and calls `loadUser` instead.
- `useAuth<User>()`, `useAuthClient<User>()`, `useAuthState<User>()` and `useSignInFlow<User>()` become the hooks from `const auth = createAuthContext<User>()`, rendered under `auth.AuthProvider`.
- `new SessionManager<User>({ ... })` adds `parseUser`; pass `(value) => value` to keep the user untyped.
- An injected `setTimeoutImpl` returns a real `setTimeout` handle.
