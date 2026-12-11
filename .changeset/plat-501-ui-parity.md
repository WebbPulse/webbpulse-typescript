---
'@webbpulse/ui': minor
---

Close the parity gaps that kept product-local buttons, fields and tables alive (PLAT-501). `Button` gains a `destructive-outline` variant (bordered, destructive text, destructive-soft hover), an `inverse` variant for quiet buttons on dark surfaces, and `busyLabel`, which announces the loading spinner as a labelled status; its font size now follows the size scale, `xs` at `sm` and `md` at `lg`. `Field` announces its error with `role="alert"`. `Table` columns take `width`, `className`, `verticalAlign` and a per-row `cellClassName`. The spinner's moving arc reads the new `--wp-spinner-indicator` token, which defaults to the current text colour. New tokens: `--wp-color-destructive-border`, `--wp-color-inverse-foreground`, `--wp-color-inverse-muted-foreground`, `--wp-color-inverse-hover` and `--wp-spinner-indicator`.
