# @webbpulse/billing

## 0.3.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.3.0

### Minor Changes

- a0fd94c: `@webbpulse/api-client` is now a peer dependency of `@webbpulse/auth`, `@webbpulse/billing` and `@webbpulse/tenancy`, accepted from 0.27.0 up to the next major (`>=0.27.0 <1`), and `@webbpulse/tenancy` is a peer of `@webbpulse/billing` from 0.2.5 (`>=0.2.5 <1`). Install them alongside: `npm install @webbpulse/auth @webbpulse/api-client`. As regular dependencies with a 0.x caret, a product that bumped api-client past the minor these packages were built with got a second, nested api-client with its own error classes and React context, which broke `instanceof` checks and `AuthProvider`. With peers the app's single copy is used, and an api-client minor no longer forces a matching bump of auth, billing and tenancy. A product that did not already list `@webbpulse/api-client` (or, for billing, `@webbpulse/tenancy`) in its own dependencies must add it.

## 0.2.7

### Patch Changes

- Updated dependencies [4b97642]
  - @webbpulse/api-client@0.34.0
  - @webbpulse/tenancy@0.2.13

## 0.2.6

### Patch Changes

- Updated dependencies [738a928]
  - @webbpulse/api-client@0.33.0
  - @webbpulse/tenancy@0.2.12

## 0.2.5

### Patch Changes

- Updated dependencies [cd73538]
  - @webbpulse/api-client@0.32.0
  - @webbpulse/tenancy@0.2.11

## 0.2.4

### Patch Changes

- Updated dependencies [0dbb1e9]
  - @webbpulse/api-client@0.31.0
  - @webbpulse/tenancy@0.2.10

## 0.2.3

### Patch Changes

- Updated dependencies [fbd1d17]
  - @webbpulse/api-client@0.30.0
  - @webbpulse/tenancy@0.2.9

## 0.2.2

### Patch Changes

- 20b6afd: Document what billing needs, which 0.2.0 did not say. It depends on `@webbpulse/api-client` ^0.28.0 and `@webbpulse/tenancy` ^0.2.7; a product on an older api-client gets a second copy, with its own polled-query cache, so move to those versions alongside billing. `useBilling`, `CheckoutButton`, `ManageBillingButton` and `BillingStatusBanner` must render inside `OrgProvider` from `@webbpulse/tenancy/react`, and throw outside one.
- Updated dependencies [20b6afd]
  - @webbpulse/api-client@0.29.0
  - @webbpulse/tenancy@0.2.8

## 0.2.1

### Patch Changes

- Updated dependencies [855e007]
- Updated dependencies [9144512]
- Updated dependencies [a21b7cd]
  - @webbpulse/api-client@0.28.0
  - @webbpulse/tenancy@0.2.7

## 0.2.0

### Minor Changes

- 7a18d9e: Let the billing helpers, hooks and buttons take an API path prefix. `billingPath`, `fetchBillingSummary`, `createCheckoutSession` and `createPortalSession` accept an optional `basePath` (default `''`), and the new `BillingProvider` from `@webbpulse/billing/react` sets it for `useBilling`, `CheckoutButton`, `ManageBillingButton` and `BillingStatusBanner`, so a product that serves `/v1/orgs/{org_id}/billing` no longer forks them.

## 0.1.4

### Patch Changes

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
- Updated dependencies [8d690a8]
  - @webbpulse/api-client@0.27.0
  - @webbpulse/tenancy@0.2.5

## 0.1.3

### Patch Changes

- Updated dependencies [510a5da]
  - @webbpulse/api-client@0.26.0
  - @webbpulse/tenancy@0.2.4

## 0.1.2

### Patch Changes

- Updated dependencies [93193f0]
  - @webbpulse/api-client@0.25.0
  - @webbpulse/tenancy@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [2402954]
  - @webbpulse/tenancy@0.2.0

## 0.1.0

### Minor Changes

- 5b16434: First release of `@webbpulse/billing` (PLAT-248): the validated org billing summary (`fetchBillingSummary`, `parseBillingSummary`, `billingDisplayState`, `usageLimitState`), the Checkout and portal session calls, and React components in `@webbpulse/billing/react`: `useBilling`, `PlanPicker`, `BillingStatusBanner`, `UsageMeters`, `CheckoutButton` and `ManageBillingButton`, the last two gated on `billing:manage`.

### Patch Changes

- Updated dependencies [7ef2186]
  - @webbpulse/tenancy@0.1.0
