---
'@webbpulse/ui': minor
---

`tokens.css` is now a neutral grayscale fallback instead of a slate and blue brand: primary, ring, info and the dark background are grays, and only destructive, success and warning keep a hue. The tokens now sit in the `wp-tokens` cascade layer, so an unlayered product theme beats them, and the README's new "Theme contract" section lists every token.

On upgrade:

1. Set your brand on `:root` without a layer: at least `--wp-color-primary`, `--wp-color-primary-foreground`, `--wp-color-primary-hover`, `--wp-color-primary-soft`, `--wp-color-ring`, `--wp-color-info` and `--wp-color-info-soft`, or the components render gray.
2. Set your dark values on your dark selector (`[data-theme='dark']`, `.dark`, or both), also without a layer. A token set only on `:root` now keeps that value in dark mode; the package's dark palette no longer shows through it.
3. If your theme lives in a cascade layer, declare that layer after `wp-tokens` (for example `@layer wp-tokens, theme;`), or it loses to the defaults.
