# @webbpulse/discovery

## 0.14.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.14.0

### Minor Changes

- fa4ddee: Take `@webbpulse/auth` as a peer dependency, accepting `>=0.37.0 <1`, instead of a
  regular `^0.38.0` dependency. Bumping auth alone no longer nests a second copy of
  auth under discovery, and an auth minor release no longer needs a matching
  discovery release. Consumers must list `@webbpulse/auth` in their own
  dependencies; every current consumer already does.

## 0.13.27

### Patch Changes

- Updated dependencies [1098d2f]
  - @webbpulse/auth@0.38.0

## 0.13.26

### Patch Changes

- Updated dependencies [f027cb1]
  - @webbpulse/auth@0.37.0

## 0.13.25

### Patch Changes

- Updated dependencies [8d690a8]
  - @webbpulse/auth@0.36.0

## 0.13.24

### Patch Changes

- Updated dependencies [df7eeee]
  - @webbpulse/auth@0.35.0

## 0.13.23

### Patch Changes

- Updated dependencies [41673ed]
- Updated dependencies [a550f3d]
  - @webbpulse/auth@0.34.0

## 0.13.22

### Patch Changes

- 1b7b097: Replace type assertions with narrowing and complete the TSDoc on every function, to pass the stricter `@webbpulse/eslint-config` rules. There is no behaviour change.
- Updated dependencies [1b7b097]
  - @webbpulse/auth@0.33.1

## 0.13.21

### Patch Changes

- Updated dependencies [36e0028]
  - @webbpulse/auth@0.33.0

## 0.13.20

### Patch Changes

- Updated dependencies [397fb61]
  - @webbpulse/auth@0.32.0

## 0.13.19

### Patch Changes

- Updated dependencies [0bd6c6e]
- Updated dependencies [b9907ac]
  - @webbpulse/auth@0.31.0

## 0.13.18

### Patch Changes

- Updated dependencies [9134433]
  - @webbpulse/auth@0.30.0

## 0.13.17

### Patch Changes

- Updated dependencies [5b8563a]
  - @webbpulse/auth@0.29.0

## 0.13.16

### Patch Changes

- Updated dependencies [12df5af]
  - @webbpulse/auth@0.28.0

## 0.13.15

### Patch Changes

- Updated dependencies [eb7ff23]
  - @webbpulse/auth@0.27.0

## 0.13.14

### Patch Changes

- Updated dependencies [0619719]
- Updated dependencies [2908e6f]
  - @webbpulse/auth@0.26.0

## 0.13.13

### Patch Changes

- Updated dependencies [0248ffd]
  - @webbpulse/auth@0.25.0

## 0.13.12

### Patch Changes

- Updated dependencies [42c230f]
  - @webbpulse/auth@0.24.0

## 0.13.11

### Patch Changes

- Updated dependencies [534f1c0]
  - @webbpulse/auth@0.23.0

## 0.13.10

### Patch Changes

- Updated dependencies [b843a48]
  - @webbpulse/auth@0.22.0

## 0.13.9

### Patch Changes

- Updated dependencies [070475e]
  - @webbpulse/auth@0.21.0

## 0.13.8

### Patch Changes

- Updated dependencies [4f285e6]
  - @webbpulse/auth@0.20.0

## 0.13.7

### Patch Changes

- Updated dependencies [0087075]
  - @webbpulse/auth@0.19.0

## 0.13.6

### Patch Changes

- Updated dependencies [287618c]
  - @webbpulse/auth@0.18.0

## 0.13.5

### Patch Changes

- Updated dependencies [dcee5eb]
  - @webbpulse/auth@0.17.0

## 0.13.4

### Patch Changes

- 6ebf85f: Float the `@webbpulse/auth` dependency on a caret range instead of pinning it
  exactly, so a consumer floating the same package resolves one copy rather than
  two.
- Updated dependencies [6ebf85f]
  - @webbpulse/auth@0.16.0

## 0.13.3

### Patch Changes

- Updated dependencies [6375ebe]
  - @webbpulse/auth@0.15.0

## 0.13.2

### Patch Changes

- @webbpulse/auth@0.14.1

## 0.13.1

### Patch Changes

- Updated dependencies [4ba9525]
  - @webbpulse/auth@0.14.0

## 0.13.0

- Lockstep version bump. No change to this package beyond the `@webbpulse/auth` dependency moving to 0.13.0.

## 0.12.1

- The OAuth provider list and the passkey availability document are read with `credentials: 'include'`, so an environment that gates its APIs on a cookie answers them instead of refusing with a 403. `fetchImpl` is still the override seam.

## 0.12.0

### Minor Changes

- Step the toolchain to TypeScript 6.0, the bridge release before 7. `base.json`
  now states `isolatedModules` explicitly, declarations are emitted by `tsc`
  rather than tsup, and the `typescript-eslint` floor moves to 8.70.0. Emitted
  JavaScript is unchanged.

### Patch Changes

- Updated dependencies
  - @webbpulse/auth@0.12.0

One line per released version. Packages version in lockstep, so a version that changed nothing here says so. Full detail is in the git history.

## 0.11.0

- New `./react` entry point with `useOAuthProviders`, the provider list read every sign-in page was holding its own copy of.

## 0.10.7

- Lockstep version bump. No change to this package.

## 0.10.6

- Lockstep version bump. No change to this package.

## 0.10.5

- Lockstep version bump. No change to this package.

## 0.10.4

- Lockstep version bump. No change to this package.

## 0.10.3

- Lockstep version bump. No change to this package.

## 0.10.2

- Lockstep version bump. No change to this package.

## 0.10.1

- Lockstep version bump. No change to this package.

## 0.10.0

- Lockstep version bump. No change to this package.

## 0.9.0

- First release. Capability discovery for the identity service, with a tri-state `Availability` and one uncredentialed read per page load.
