# @webbpulse/tsconfig

Shared TypeScript compiler configurations.

```json
{ "extends": "@webbpulse/tsconfig/vite-app.json" }
```

| Config          | For                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `base.json`     | Everything else extends this. Strict, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature`. |
| `library.json`  | Published packages. Declarations and source maps.                                                                                             |
| `vite-app.json` | Vite applications. DOM libs and the JSX transform.                                                                                            |
| `node.json`     | Node tooling and scripts.                                                                                                                     |

`moduleResolution` is `bundler` throughout, for code a bundler
resolves.

## TypeScript 6

TypeScript 6 changes the defaults for options a config leaves unset, so
`base.json` states the ones adopters rely on rather than inheriting them.
`target`, `lib`, `module`, `moduleResolution`, `strict`, `esModuleInterop` and
`skipLibCheck` are all explicit, so they mean the same under both compilers. So
is `isolatedModules`, which is off unless a config sets it or
`verbatimModuleSyntax`.

The `types` default also changed. TypeScript 5.8 pulled in every `@types`
package in scope; 6.0 includes none unless a config asks. Nothing here sets
`types`, so a project that relied on an ambient `@types` package appearing on
its own now states it, or reaches it through a `/// <reference types="..." />`
directive, which still works.

## `node.json` and `types`

`node.json` sets no `types` array. It used to pin `["node"]`, which forced every
consumer without `@types/node` installed to override it: a Vite config file is
often compiled by `node.json` and may need no Node types at all, and a `types`
entry that cannot be resolved is a compile error rather than a warning.

With the array absent, TypeScript 6 includes no ambient `@types` package, even
with `@types/node` installed. Tooling that uses globals such as `process` installs
`@types/node` and asks for it:

```json
{
  "extends": "@webbpulse/tsconfig/node.json",
  "compilerOptions": { "types": ["node"] }
}
```
