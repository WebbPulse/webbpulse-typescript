---
'@webbpulse/ui': minor
---

`Skeleton` is now an unstyled slot that each product draws in its own design. It renders a `span` (or its child with `asChild`) hidden from assistive technology, with the stable `wp-skeleton` class and `data-slot="skeleton"`, and passes `className` and `style` through. The new `SkeletonRegion` marks the loading region with `aria-busy` and an optional visually hidden `label`. `styles.css` no longer ships any `wp-skeleton*` rule or the `wp-pulse` animation, and `tokens.css` drops the `--wp-skeleton-*` tokens, so a product that relied on the shared pulsing bar must style `.wp-skeleton` itself.
