---
"@webbpulse/eslint-config": minor
---

`reactConfig` now bundles `eslint-plugin-react-hooks` and `eslint-plugin-react-refresh` and turns their rules on without a `plugins` option, so an application's ESLint config is one `reactConfig({ project, tsconfigRootDir, prettier: true })` call. The `plugins` option still works and replaces the bundled plugin of the same name. `baseConfig` and `reactConfig` gain a `prettier` option that adds the `prettier/prettier` rule through `eslint-plugin-prettier`, and a `webExtension` option that adds the WebExtension globals such as `chrome`. Prettier 3 is now a peer dependency.
