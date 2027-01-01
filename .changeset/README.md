# Changesets

Versioning for this repository. Every change that alters a published package
needs a changeset, which is a small markdown file recording which packages moved
and by how much. CI fails a pull request that touches anything under `packages/`,
READMEs included, without adding a changeset or updating a `CHANGELOG.md`.

```bash
npm run changeset          # describe the change, pick the bump for each package
npm run version-packages   # apply the pending changesets and refresh the lockfile
```

`version-packages` rewrites the affected `package.json` versions, folds the
pending changeset files into each package's `CHANGELOG.md`, and deletes them.
The publish workflow reads the resulting versions and skips any that
CodeArtifact already holds.

## Why changesets rather than one tag for the whole repository

A release is one `vX.Y.Z` tag on the repository, but that tag does not set the
package versions. Each package moves only when a changeset names it.

One version for every package would be simpler, but the packages change at
different rates. `@webbpulse/tsconfig` and `@webbpulse/qrcode` change rarely;
`@webbpulse/api-client` and `@webbpulse/auth` change often. Under one version,
every api-client patch would also republish tsconfig, so an application pinning
tsconfig would see a stream of versions with identical contents and no way to
tell a real change from a bystander bump.

The cost is that a contributor has to remember the changeset. CI enforces it
rather than relying on memory.
