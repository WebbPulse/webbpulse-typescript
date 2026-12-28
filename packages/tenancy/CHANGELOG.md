# @webbpulse/tenancy

## 0.3.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.3.0

### Minor Changes

- a0fd94c: `@webbpulse/api-client` is now a peer dependency of `@webbpulse/auth`, `@webbpulse/billing` and `@webbpulse/tenancy`, accepted from 0.27.0 up to the next major (`>=0.27.0 <1`), and `@webbpulse/tenancy` is a peer of `@webbpulse/billing` from 0.2.5 (`>=0.2.5 <1`). Install them alongside: `npm install @webbpulse/auth @webbpulse/api-client`. As regular dependencies with a 0.x caret, a product that bumped api-client past the minor these packages were built with got a second, nested api-client with its own error classes and React context, which broke `instanceof` checks and `AuthProvider`. With peers the app's single copy is used, and an api-client minor no longer forces a matching bump of auth, billing and tenancy. A product that did not already list `@webbpulse/api-client` (or, for billing, `@webbpulse/tenancy`) in its own dependencies must add it.

## 0.2.13

### Patch Changes

- Updated dependencies [4b97642]
  - @webbpulse/api-client@0.34.0

## 0.2.12

### Patch Changes

- Updated dependencies [738a928]
  - @webbpulse/api-client@0.33.0

## 0.2.11

### Patch Changes

- Updated dependencies [cd73538]
  - @webbpulse/api-client@0.32.0

## 0.2.10

### Patch Changes

- Updated dependencies [0dbb1e9]
  - @webbpulse/api-client@0.31.0

## 0.2.9

### Patch Changes

- Updated dependencies [fbd1d17]
  - @webbpulse/api-client@0.30.0

## 0.2.8

### Patch Changes

- Updated dependencies [20b6afd]
  - @webbpulse/api-client@0.29.0

## 0.2.7

### Patch Changes

- Updated dependencies [855e007]
- Updated dependencies [9144512]
- Updated dependencies [a21b7cd]
  - @webbpulse/api-client@0.28.0

## 0.2.6

### Patch Changes

- c6cefb1: The `SUSPENDED_ORG_PERMISSIONS` TSDoc and the README describe the API's suspended-org behaviour since webbpulse 0.154.0 and 0.155.0: read-only `POST` routes and `allow_when_suspended` routes still pass, and a billing suspension refuses writes with 402 `billing_lapsed` rather than 403 `org_suspended` (PLAT-582).

## 0.2.5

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

## 0.2.4

### Patch Changes

- Updated dependencies [510a5da]
  - @webbpulse/api-client@0.26.0

## 0.2.3

### Patch Changes

- 0d9c15c: Lock `SUSPENDED_ORG_PERMISSIONS` and `canInOrg` to `webbpulse.tenancy.core` 0.125.0 with a parity test over every role, status and permission.

## 0.2.2

### Patch Changes

- 0f4ed2a: Bind the role-matrix parity test to `webbpulse.tenancy.core` from webbpulse v0.123.0, with a script that regenerates the fixture from any webbpulse-python tag. No runtime change.

## 0.2.1

### Patch Changes

- Updated dependencies [93193f0]
  - @webbpulse/api-client@0.25.0

## 0.2.0

### Minor Changes

- 2402954: Org deletion (PLAT-315): the public `ERASURE_COMMITMENT`, the `OrgDeletionReceipt` type with its boundary validator `parseOrgDeletionReceipt`, `deleteOrg(client, orgId)` for `DELETE /orgs/{org_id}`, and `DeleteOrgDialog` in `@webbpulse/tenancy/react`, which renders only for `org:delete`, requires typing the org slug, states the commitment and then shows the receipt.

## 0.1.0

### Minor Changes

- 7ef2186: First release of `@webbpulse/tenancy` (PLAT-245): the shared org role and permission matrix (`ROLE_PERMISSIONS`, `can`, `canInOrg`), the `OrgId` brand, a validated `GET /me/orgs` reader (`fetchMyOrgs`, `parseOrgSummary`, `TenancyResponseError`, `isOrgNotFound`), and React bindings in `@webbpulse/tenancy/react`: `OrgProvider`, `useOrg`, `useRole`, `usePermission`, `useOrgClient`, `RequirePermission` and `OrgSwitcher`.
