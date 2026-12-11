# @webbpulse/ui

## 0.5.0

### Minor Changes

- 10cd261: Close the parity gaps that kept CarModPicker's local primitives alive (PLAT-511). New `Textarea`, built with `Input` from the new `inputVariants`. `cn` now takes clsx-style dictionaries, arrays and numbers, and `createCn(merge)` builds a merging joiner such as `createCn(twMerge)` without the package depending on tailwind-merge. `ConfirmDialog` takes an external `loading`, a `loadingLabel`, an `error` shown as an alert and a `data-testid`. `Dialog` passes `data-testid` and other DOM attributes to its panel and supports `modal={false}`. `Spinner` gains a `decorative` mode and `xs` and `xl` sizes. `Tabs` gains a `listOnly` mode. `Menu` gains `MenuCheckboxItem` and `MenuSub`. `Select` takes `open`, `defaultOpen` and `onOpenChange`. Everything is backward compatible.

## 0.4.0

### Minor Changes

- 684b3fc: Add `Combobox`, a searchable select on Radix Popover, and `ComboboxList`, its search field and listbox alone (PLAT-485). Both follow the ARIA combobox pattern: the search field owns the listbox through `aria-controls` and tracks the active option with `aria-activedescendant`; the arrows, Home, End and Enter drive it, and options can be grouped, disabled, indented, given shortcuts, or created from unmatched text. `Combobox` works controlled or uncontrolled in single or `multiple` mode, renders hidden inputs for `name`, and loads options through `loadOptions(query, signal)` with a delay and aborted stale requests. `matchComboboxOption` is the default filter. The package gains a runtime dependency on `@radix-ui/react-popover` 1.3.4.
- 172aa72: Close the parity gaps that kept product-local buttons, fields and tables alive (PLAT-501). `Button` gains a `destructive-outline` variant (bordered, destructive text, destructive-soft hover), an `inverse` variant for quiet buttons on dark surfaces, and `busyLabel`, which announces the loading spinner as a labelled status; its font size now follows the size scale, `xs` at `sm` and `md` at `lg`. `Field` announces its error with `role="alert"`. `Table` columns take `width`, `className`, `verticalAlign` and a per-row `cellClassName`. The spinner's moving arc reads the new `--wp-spinner-indicator` token, which defaults to the current text colour. New tokens: `--wp-color-destructive-border`, `--wp-color-inverse-foreground`, `--wp-color-inverse-muted-foreground`, `--wp-color-inverse-hover` and `--wp-spinner-indicator`.

## 0.3.0

### Minor Changes

- 4c94980: Add `ThemeToggle`, `CopyButton` with `useCopy`, `Skeleton` and `SkeletonRows`, `EmptyState`, `LoadError`, and `OfflineBanner` with `useBrowserOnline` (PLAT-483). `ThemeToggle` reads and cycles any store shaped like the app-shell `ThemeStore` (`subscribe`, `getSnapshot`, `getServerSnapshot`, `toggle`) without depending on app-shell. `useCopy` writes to the clipboard and holds a `copied` or `failed` status for `resetAfter` milliseconds; `CopyButton` shows that status in place. `LoadError` is an alert with a retry button, `EmptyState` a centred message with an optional title, icon and action, and `OfflineBanner` a polite status shown while the `online` prop, or `navigator.onLine` when it is left out, reads offline. `tokens.css` gains `--wp-skeleton-duration` and `--wp-skeleton-height`.

## 0.2.0

### Minor Changes

- e601a94: Add `Dialog` and `ConfirmDialog` (PLAT-455). `Dialog` is a modal on `@radix-ui/react-dialog` with a focus trap, Escape and outside-click dismissal, and focus returned to whatever held it on open; it takes `open`/`onOpenChange` or `trigger`/`defaultOpen`, `title`, `description`, `hideTitle`, `size` (`sm`, `md`, `lg`, `xl`), `footer`, `closeLabel` and `hideClose`, and `DialogClose` turns a footer button into a close control. `ConfirmDialog` asks a yes-or-no question with a `default` or `destructive` confirm button, awaits a promise from `onConfirm` (closing on resolve, staying open on reject), calls `onCancel` on any dismissal, and with `confirmation` keeps the confirm button disabled until a phrase is typed. `tokens.css` gains overlay, surface, shadow, dialog width, z-index, semibold and line-height variables, and `styles.css` styles the dialog, field, label and input classes.
- 82cb4e7: Add `Table`, `Switch`, `Checkbox`, `Field`, `Input` and `Select` (PLAT-456). `Table` is generic over its row type, takes columns as `{ key, header, cell, align }` with `sortable: true` and `sortValue` for sortable ones, sorts from real header buttons with `aria-sort` (controlled through `sort` and `onSortChange` or uncontrolled through `defaultSort`), and shows an `emptyState`; it does not virtualise. `Switch` and `Checkbox` wrap Radix Switch and Checkbox. `Select` wraps Radix Select behind an `options` list. `Field` wires a label, hint and error to its control through `id`, `aria-describedby`, `aria-invalid` and `aria-required`. `tokens.css` gains switch, checkbox and select sizing variables.
- f6599b7: Add `Tabs`, `ToastProvider` with `useToast`, `Tooltip` and `Menu` (PLAT-457). `Tabs` takes its tabs as data (`{ value, label, content, count, disabled }`) and works controlled or uncontrolled. `ToastProvider` holds the toasts and `useToast()` raises them through `show`, `error`, `dismiss` and `dismissAll`; info toasts are announced politely and errors assertively. `Tooltip` opens on hover and keyboard focus. `Menu` is a dropdown with `MenuItem`, `MenuLabel` and `MenuSeparator`, navigable with the arrow keys and typeahead. `tokens.css` gains menu, tooltip and toast sizing variables and a toast layer.

## 0.1.0

### Minor Changes

- 86a9db0: First release of `@webbpulse/ui` (PLAT-454): `Button` (variants `primary`, `secondary`, `outline`, `ghost`, `destructive`, `link`; sizes `sm`, `md`, `lg`, `icon`; `asChild` through `@radix-ui/react-slot`; `loading`; `type="button"` by default), `Spinner` (a polite `role="status"` named by its `label`), `Badge` (`neutral`, `primary`, `success`, `warning`, `destructive`, `info`, `outline`), a dependency-free `cn` that joins class names without Tailwind merging, and the `buttonVariants`, `spinnerVariants` and `badgeVariants` class builders. `@webbpulse/ui/tokens.css` declares the `--wp-*` theme variables for light (`:root`, `[data-theme='light']`) and dark (`[data-theme='dark']`, `.dark`), and `@webbpulse/ui/styles.css` styles every primitive from those variables alone, so it works without Tailwind. Runtime dependencies are React and React DOM as peers, the Radix packages pinned exactly and `class-variance-authority` 0.7.1, so the source can be vendored as a plain directory copy.
