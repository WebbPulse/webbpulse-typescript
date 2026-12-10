# webbpulse-typescript

Shared TypeScript packages for the WebbPulse applications, published to
CodeArtifact under the `@webbpulse` scope. CarModPicker and WebbPulse Portfolio
both consume them, and the point of this repository is one answer to each shared
problem rather than two.

## Contents

| Package                                                  | What it is                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| [`@webbpulse/api-client`](packages/api-client)           | Typed fetch client, with polling hooks in its own entry.     |
| [`@webbpulse/app-shell`](packages/app-shell)             | Stale chunk recovery, lazy routes and an error boundary.     |
| [`@webbpulse/billing`](packages/billing)                 | Plan picker, billing status, usage meters, Stripe buttons.   |
| [`@webbpulse/auth`](packages/auth)                       | Identity client, with React and panel hooks in own entries.  |
| [`@webbpulse/config`](packages/config)                   | Validated accessors over `import.meta.env`.                  |
| [`@webbpulse/discovery`](packages/discovery)             | What a deployment of the identity service can do.            |
| [`@webbpulse/error-reporting`](packages/error-reporting) | Opt-in browser error reporting to a Spanwake DSN.            |
| [`@webbpulse/qrcode`](packages/qrcode)                   | Dependency free byte mode QR encoder.                        |
| [`@webbpulse/tenancy`](packages/tenancy)                 | Org context, org switching and permission gated rendering.   |
| [`@webbpulse/ui`](packages/ui)                           | Accessible primitives themed by CSS variables.               |
| [`@webbpulse/eslint-config`](packages/eslint-config)     | Shared flat ESLint configurations, and the Prettier options. |
| [`@webbpulse/tsconfig`](packages/tsconfig)               | Shared compiler configurations.                              |

Each package README is the reference for its own API. `@webbpulse/ui` is themed
by CSS variables rather than a Tailwind preset, so applications on different
Tailwind majors, or on no Tailwind at all, share the same primitives.

## What lives where

The frontend primitives both applications had written twice now live here, and
the applications import them rather than keeping local copies:

- **QR and TOTP provisioning encoding** is `@webbpulse/qrcode`. Both
  applications had a near-identical byte mode encoder next to their MFA
  enrolment panel.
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
  current-user load and the two test seams each application had copied, so an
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

Deliberately not shared: theme tokens, colours and the UI kits; the toast host; each
application's domain API surface; and each application's route table and
sign-in pages around the shared guards. Whether call sites
throw and catch `ApiError` or read `{ data, error }` through
`createEnvelopeClient` is a per-application choice, and `@webbpulse/api-client`
supports both.

## Installing from CodeArtifact

The packages are private. Point npm at the CodeArtifact repository first.

```bash
aws codeartifact login \
  --tool npm \
  --domain webbpulse \
  --domain-owner 432410731887 \
  --repository npm \
  --region us-west-2

npm install @webbpulse/api-client @webbpulse/auth @webbpulse/config
```

`login` writes the registry and a twelve hour token into `~/.npmrc`. For a
checkout that should carry the scope binding in version control instead, this
repository's [`.npmrc`](.npmrc) reads both values from the environment:

```bash
export CODEARTIFACT_DOMAIN_OWNER=432410731887
export CODEARTIFACT_REGISTRY_HOST="webbpulse-${CODEARTIFACT_DOMAIN_OWNER}.d.codeartifact.us-west-2.amazonaws.com/npm/npm/"
CODEARTIFACT_AUTH_TOKEN="$(aws codeartifact get-authorization-token \
  --domain webbpulse --domain-owner "$CODEARTIFACT_DOMAIN_OWNER" \
  --region us-west-2 --query authorizationToken --output text)" npm ci
```

The token is scoped to the one `npm` command that needs it. Never `export` it or
echo it: a token in your shell environment ends up in logs, transcripts and
child processes. Prefer `aws codeartifact login` above when you do not need the
checked-in `.npmrc`.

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

## Toolchain

Node 22, npm workspaces, TypeScript 6.0 strict, tsup emitting ESM with `tsc`
emitting the type declarations, Vitest, ESLint 9 flat config, Prettier,
changesets.

ESM only: both applications are Vite bundled and neither needs CommonJS. The
core packages depend on nothing beyond the standard library, and React is a peer
dependency of `@webbpulse/auth` that only the `/react` entry point touches.

## Local development

```bash
npm install
npm run build        # tsup across every workspace
npm run type-check
npm run lint
npm run format:check
npm run test:run
npm run test:run -- --coverage
```

`@webbpulse/auth` resolves `@webbpulse/api-client` through its built `dist`, so
run `npm run build` once after a fresh clone before type checking.

## Versioning

Changesets, with each package versioned independently, though in practice the
set moves in lockstep.

```bash
npm run changeset          # record what changed and how much it moves
npm run version-packages   # apply pending changesets, update changelogs
```

Publishing happens on a `v*` tag through
[`.github/workflows/publish.yml`](.github/workflows/publish.yml). CI requires a
changeset on any pull request touching `packages/`. See
[`.changeset/README.md`](.changeset/README.md) for the versioning rationale.

### Required repository configuration

Both workflows call the organisation's reusable workflows in `WebbPulse/.github`.

| Secret                          | Used by       | What it is                                                                                                                               |
| ------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `CODEARTIFACT_PUBLISH_ROLE_ARN` | `publish.yml` | IAM role in the Platform account, assumed via OIDC. Its trust policy admits only `repo:WebbPulse/webbpulse-typescript:ref:refs/tags/v*`. |
| `CODEARTIFACT_DOMAIN_OWNER`     | `publish.yml` | AWS account id owning the CodeArtifact domain: `432410731887`.                                                                           |

A GitHub Environment named `publish` gates the publish job; add required
reviewers there if a release should need approval. `ci.yml` needs no secrets:
this repository publishes the `@webbpulse` scope rather than consuming it.
