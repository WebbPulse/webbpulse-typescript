---
'@webbpulse/ui': minor
---

Add `Dialog` and `ConfirmDialog` (PLAT-455). `Dialog` is a modal on `@radix-ui/react-dialog` with a focus trap, Escape and outside-click dismissal, and focus returned to whatever held it on open; it takes `open`/`onOpenChange` or `trigger`/`defaultOpen`, `title`, `description`, `hideTitle`, `size` (`sm`, `md`, `lg`, `xl`), `footer`, `closeLabel` and `hideClose`, and `DialogClose` turns a footer button into a close control. `ConfirmDialog` asks a yes-or-no question with a `default` or `destructive` confirm button, awaits a promise from `onConfirm` (closing on resolve, staying open on reject), calls `onCancel` on any dismissal, and with `confirmation` keeps the confirm button disabled until a phrase is typed. `tokens.css` gains overlay, surface, shadow, dialog width, z-index, semibold and line-height variables, and `styles.css` styles the dialog, field, label and input classes.
