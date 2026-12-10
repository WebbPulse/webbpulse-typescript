---
'@webbpulse/eslint-config': minor
---

`baseConfig` now enforces the estate code standards. TSDoc blocks are required, with `@param`, `@returns` and `@throws`, through `eslint-plugin-jsdoc` in TypeScript mode. Type assertions other than `as const` are banned. A disable must name one rule on one line, and a disable that suppresses nothing is an error. `@ts-expect-error` needs a description, and `@ts-ignore` and `@ts-nocheck` are banned. Test files are exempt from the TSDoc rules and may use type assertions. The globs are exported as `TEST_FILES`. Expect new lint errors on upgrade.
