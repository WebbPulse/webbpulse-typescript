---
'@webbpulse/ui': minor
---

Add `Table`, `Switch`, `Checkbox`, `Field`, `Input` and `Select` (PLAT-456). `Table` is generic over its row type, takes columns as `{ key, header, cell, align }` with `sortable: true` and `sortValue` for sortable ones, sorts from real header buttons with `aria-sort` (controlled through `sort` and `onSortChange` or uncontrolled through `defaultSort`), and shows an `emptyState`; it does not virtualise. `Switch` and `Checkbox` wrap Radix Switch and Checkbox. `Select` wraps Radix Select behind an `options` list. `Field` wires a label, hint and error to its control through `id`, `aria-describedby`, `aria-invalid` and `aria-required`. `tokens.css` gains switch, checkbox and select sizing variables.
