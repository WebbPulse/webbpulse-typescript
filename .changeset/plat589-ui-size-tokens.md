---
'@webbpulse/ui': minor
---

`styles.css` no longer hard-codes a length, line height or opacity. New tokens carry them, each defaulting to the value it replaced: `--wp-border-width`, `--wp-line-height-none`, `--wp-icon-size`, `--wp-icon-size-lg`, `--wp-spinner-size-xs` to `--wp-spinner-size-xl`, `--wp-spinner-stroke-width`, `--wp-badge-height`, `--wp-textarea-min-height`, `--wp-switch-thumb-offset`, `--wp-tabs-indicator-width`, `--wp-skeleton-meta-width`, `--wp-skeleton-pulse-opacity` and `--wp-empty-state-max-width`. Inputs gain a hover border from `--wp-input-border-hover`, which defaults to `var(--wp-color-input)` so nothing changes until a theme sets it; disabled and invalid inputs keep their own border.
