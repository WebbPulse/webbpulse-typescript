# webbpulse-typescript

Shared TypeScript packages for the web frontends of WebbPulse's products: the
API client, sign-in, org and billing clients, UI primitives, and the lint,
compiler, test and bundle size configuration those frontends build with. They
are for WebbPulse applications, which are React apps built with Vite, and are
published privately to AWS CodeArtifact under the `@webbpulse` scope.

Each package solves a problem several products share, so a fix lands once and
every product picks it up with a version bump. The API, sign-in, org and billing
packages expect a WebbPulse backend's routes and error envelope; the rest do not
depend on one.

## Contents

| Package                                                  | What it is                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| [`@webbpulse/api-client`](packages/api-client)           | Typed fetch client, with polling and paged list hooks.       |
| [`@webbpulse/app-shell`](packages/app-shell)             | Chunk recovery, error boundary, theme, page meta and times.  |
| [`@webbpulse/billing`](packages/billing)                 | Plan picker, billing status, usage meters, Stripe buttons.   |
| [`@webbpulse/auth`](packages/auth)                       | Identity client, with React and panel hooks in own entries.  |
| [`@webbpulse/bundle-budget`](packages/bundle-budget)     | Vite plugin and CLI that check bundle size budgets.          |
| [`@webbpulse/config`](packages/config)                   | Validated accessors over `import.meta.env`.                  |
| [`@webbpulse/discovery`](packages/discovery)             | What a deployment of the identity service can do.            |
| [`@webbpulse/error-reporting`](packages/error-reporting) | Opt-in browser error reporting to a Spanwake DSN.            |
| [`@webbpulse/qrcode`](packages/qrcode)                   | Dependency free byte mode QR encoder.                        |
| [`@webbpulse/tenancy`](packages/tenancy)                 | Org context, org switching and permission gated rendering.   |
| [`@webbpulse/ui`](packages/ui)                           | Accessible primitives themed by CSS variables.               |
| [`@webbpulse/vitest-config`](packages/vitest-config)     | Shared Vitest preset, jest-dom setup and jsdom shims.        |
| [`@webbpulse/eslint-config`](packages/eslint-config)     | Shared flat ESLint configurations, and the Prettier options. |
| [`@webbpulse/tsconfig`](packages/tsconfig)               | Shared compiler configurations.                              |

Each package README is the reference for its own API. `@webbpulse/ui` is themed
by CSS variables rather than a Tailwind preset, so applications on different
Tailwind majors, or on no Tailwind at all, share the same primitives.

## What lives where

Where to look for a primitive that applications would otherwise write
themselves:

- **QR and TOTP provisioning encoding** is `@webbpulse/qrcode`, for the
  MFA enrolment panel.
- **Capability discovery**, the pre-auth probes that decide whether a sign-in
  page offers passkeys or a given OAuth provider, is `@webbpulse/discovery`,
  along with the `identityOriginFrom` and `identityUrl` pair every consumer of
  those gates needs. `Availability` is tri-state, since a read that could not be
  made is not the same as a deployment saying no.
- **The React session binding** is `@webbpulse/auth/react`. `AuthProvider` and
  `useAuth` own token lifetime, the silent refresh, StrictMode double-mount
  safety and the session-ended fan-out, so an application does not hand-roll a
  provider. `useOAuthCallback` handles the callback landing page,
  `usePasskeySignInSupport` decides whether to draw a passkey button, and
  `useEmailVerificationLink` spends a mailed token exactly once.
- **The identity client singleton** is `createIdentityClientSingleton` in
  `@webbpulse/auth/browser`. The lazy build, the origin derivation, the
  current-user load and the two test seams, so an application's
  `identityClient` module is a configuration call plus its own re-exports.
- **The sign-in controls' behaviour** is `usePasskeySignInButton` and
  `useOAuthProviderLinks` in `@webbpulse/auth/react`: the conditional-mediation
  ceremony and its teardown, and the provider list turned into built start URLs.
  State and handlers only, so each application keeps its own markup.
- **The identity settings panels** are `@webbpulse/auth/panels`: the load,
  mutate, report and reload loop behind the passkey, connected accounts and TOTP
  pages, headless, so each application keeps its own markup and copy.
- **The route guards** are `@webbpulse/auth/react-router`: `RequireAuth` and
  `RequireGuest`, with their `useRequireAuth` and `useRequireGuest` hooks, carry
  a deep link through sign-in by `state.from` or `?returnTo=`, reject
  off-origin return paths, and hand a signed-in visitor off to an absolute URL.
  `react-router-dom` 7 is an optional peer that only this entry point touches.
- **The OAuth provider list** is `useOAuthProviders` in
  `@webbpulse/discovery/react`.
- **The theme preference** is `@webbpulse/app-shell/theme`: the stored light,
  dark or system choice, the `data-theme` attribute, cross-tab sync and the
  pre-paint boot script. Each application keeps its own colours and toggle.
- **The UI primitives and the toast host** are `@webbpulse/ui`. It ships a
  neutral default for every theme variable, and each application sets its own
  values.

Deliberately not shared: each application's brand colours and theme values, its
domain API surface, and its route table and sign-in pages around the shared
guards. Whether call sites throw and catch `ApiError` or read `{ data, error }`
through `createEnvelopeClient` is a per-application choice, and
`@webbpulse/api-client` supports both.

## Installing from CodeArtifact

The packages are private. Point npm at the CodeArtifact repository first.

```bash
aws codeartifact login \
  --tool npm \
  --domain webbpulse \
  --domain-owner 432410731887 \
  --repository npm \
  --namespace webbpulse \
  --region us-west-2 \
  --profile WebbPulse-Artifacts/AgentToolkit >/dev/null 2>&1

npm install @webbpulse/api-client @webbpulse/auth @webbpulse/config
```

`login` writes the `@webbpulse` scope binding and a twelve hour token into
`~/.npmrc`. `--namespace` is required: without it the login replaces the default
registry for every package. Commit only the scope binding in the consumer's own
`.npmrc`; pnpm 12 ignores `${ENV}` tokens in repository-controlled npmrc files.

Never call `aws codeartifact get-authorization-token` in a shell and never read
`~/.npmrc`: a token on a command line ends up in logs, transcripts and child
processes.

In CI the token comes from OIDC. There are no personal tokens anywhere. Domain
`webbpulse`, repository `npm`, region `us-west-2`, account `432410731887`.

### pnpm consumers

pnpm 12 refuses any version published less than a day ago (`minimumReleaseAge`),
so a fresh `@webbpulse` release fails `pnpm install --frozen-lockfile` in CI for
24 hours. Every pnpm project that depends on these packages commits a
`pnpm-workspace.yaml` beside its `package.json` that exempts our own scope and
keeps the floor for everything else:

```yaml
minimumReleaseAgeExclude:
  - '@webbpulse/*'
```

Do not list individual versions there, and do not lower `minimumReleaseAge`.

The one exception is a fix for a published security advisory that is still
inside the window. Its entry names the exact version, such as
`'minimatch@11.0.28'`, never the whole package, and the pull request that adds it
links the advisory and says when the entry can be removed.

## Toolchain

Node 22, npm workspaces, TypeScript 6.0 strict, tsup emitting ESM with `tsc`
emitting the type declarations, Vitest, ESLint 10 flat config, Prettier,
changesets.

ESM only: the consuming applications are bundled by Vite and none needs
CommonJS. `@webbpulse/app-shell` and `@webbpulse/ui` require React as a peer. In
`api-client`, `auth`, `billing`, `discovery` and `tenancy` React is an optional
peer that only their React entry points touch. Packages that build on another
`@webbpulse` package take it as a peer, so an application holds one copy. Only
`ui` (Radix), `error-reporting` (the Sentry browser SDK) and `eslint-config`
(ESLint plugins) have runtime dependencies.

## Local development

```bash
npm install
npm run build        # every workspace that has a build
npm run type-check
npm run lint
npm run format:check
npm run test:run
npm run test:run -- --coverage
```

Packages resolve each other's types through the built `dist` (`auth` and
`tenancy` need `api-client`, `billing` needs `api-client` and `tenancy`,
`discovery` needs `auth`), so run `npm run build` once after a fresh clone before
type checking. The tests resolve workspace imports to source and need no build.

CI runs the same commands plus the property tests, coverage thresholds and
workflow checks in [`.github/workflows/ci.yml`](.github/workflows/ci.yml). A
separate workflow runs the mutation tests weekly.

## Versioning and release

Changesets, with each package versioned independently.

```bash
npm run changeset          # record what changed and how much it moves
npm run version-packages   # apply pending changesets, update changelogs
```

CI requires a changeset on any pull request touching `packages/`, README files
included. See [`.changeset/README.md`](.changeset/README.md) for the versioning
rationale.

To release:

1. Run `npm run version-packages` on a branch and open a pull request into `main`
   whose title ends in `, release X.Y.Z`. That number names the repository's
   release tag and is separate from the package versions.
2. On merge, [`release.yml`](.github/workflows/release.yml) reads the commit
   subject and pushes the tag `vX.Y.Z`. A commit without that suffix tags
   nothing.
3. The tag starts [`publish.yml`](.github/workflows/publish.yml), which checks
   that the tagged commit is on `main` and publishes the packages in dependency
   order. A package whose version is already in CodeArtifact is skipped.

### Required repository configuration

The workflows call the organisation's reusable workflows in `WebbPulse/.github`.

| Secret                          | Used by       | What it is                                                                                                                               |
| ------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `CODEARTIFACT_PUBLISH_ROLE_ARN` | `publish.yml` | IAM role in the Platform account, assumed via OIDC. Its trust policy admits only `repo:WebbPulse/webbpulse-typescript:ref:refs/tags/v*`. |
| `CODEARTIFACT_DOMAIN_OWNER`     | `publish.yml` | AWS account id owning the CodeArtifact domain: `432410731887`.                                                                           |

A GitHub Environment named `publish` gates the publish job; add required
reviewers there if a release should need approval. `release.yml` tags through
the WebbPulse Release GitHub App, whose `RELEASE_TAG_APP_PRIVATE_KEY` secret and
`RELEASE_TAG_APP_CLIENT_ID` variable live in an Environment named `release-tag`.
`ci.yml` needs no secrets: this repository publishes the `@webbpulse` scope
rather than consuming it.
