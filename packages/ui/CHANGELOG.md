# @webbpulse/ui

## 0.9.1

### Patch Changes

- 4f890a5: A `Dialog` or `ConfirmDialog` opened from a `MenuItem` returns focus to the control that opened the menu when it closes, instead of leaving it on the page body.

## 0.9.0

### Minor Changes

- b4ca3fd: Add `DateInput`, a native date box that keeps a date while it is typed, for a
  value that follows late from the address or a server read.

## 0.8.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.8.0

### Minor Changes

- cff6311: `Skeleton` is now an unstyled slot that each product draws in its own design. It renders a `span` (or its child with `asChild`) hidden from assistive technology, with the stable `wp-skeleton` class and `data-slot="skeleton"`, and passes `className` and `style` through. The new `SkeletonRegion` marks the loading region with `aria-busy` and an optional visually hidden `label`. `styles.css` no longer ships any `wp-skeleton*` rule or the `wp-pulse` animation, and `tokens.css` drops the `--wp-skeleton-*` tokens, so a product that relied on the shared pulsing bar must style `.wp-skeleton` itself.

## 0.7.0

### Minor Changes

- 43d74a2: `InlineField` renders a `Checkbox` or `Switch` on one line with its label, with `Field`'s hint, error and `required` wiring: the label points at the control, so the control's accessible name is the label text and clicking the label toggles it. The gap comes from the new `--wp-inline-field-gap` token (default `--wp-space-2`), and `InlineFieldProps` is exported. `Field required` now renders the asterisk beside the label element instead of inside it, so the control's accessible name, and `getByLabelText`, match the label text alone; the control still carries `aria-required`, and the field looks the same. Fields that are not required render exactly as before.
- 990fcd3: `tokens.css` is now a neutral grayscale fallback instead of a slate and blue brand: primary, ring, info and the dark background are grays, and only destructive, success and warning keep a hue. The tokens now sit in the `wp-tokens` cascade layer, so an unlayered product theme beats them, and the README's new "Theme contract" section lists every token.
  
  On upgrade:
  
  1. Set your brand on `:root` without a layer: at least `--wp-color-primary`, `--wp-color-primary-foreground`, `--wp-color-primary-hover`, `--wp-color-primary-soft`, `--wp-color-ring`, `--wp-color-info` and `--wp-color-info-soft`, or the components render gray.
  2. Set your dark values on your dark selector (`[data-theme='dark']`, `.dark`, or both), also without a layer. A token set only on `:root` now keeps that value in dark mode; the package's dark palette no longer shows through it.
  3. If your theme lives in a cascade layer, declare that layer after `wp-tokens` (for example `@layer wp-tokens, theme;`), or it loses to the defaults.

## 0.6.0

### Minor Changes

- f78a262: `styles.css` no longer hard-codes a length, line height or opacity. New tokens carry them, each defaulting to the value it replaced: `--wp-border-width`, `--wp-line-height-none`, `--wp-icon-size`, `--wp-icon-size-lg`, `--wp-spinner-size-xs` to `--wp-spinner-size-xl`, `--wp-spinner-stroke-width`, `--wp-badge-height`, `--wp-textarea-min-height`, `--wp-switch-thumb-offset`, `--wp-tabs-indicator-width`, `--wp-skeleton-meta-width`, `--wp-skeleton-pulse-opacity` and `--wp-empty-state-max-width`. Inputs gain a hover border from `--wp-input-border-hover`, which defaults to `var(--wp-color-input)` so nothing changes until a theme sets it; disabled and invalid inputs keep their own border.
- fb2844d: Every component that renders an element now takes extra classes, merged after its own through `cn`: `Tooltip` takes `className` for the bubble; `MenuLabel` and `MenuSeparator` take `className` (and `MenuSeparatorProps` is exported); `ConfirmDialog` takes `className` for its panel; `ToastProvider` takes `viewportClassName` and `toastClassName`, and a toast's options take `className`; `ComboboxList` takes `listboxClassName`, and `Combobox` takes `contentClassName` for the popover panel and `listboxClassName` for the listbox.
- 10ed945: The form controls take a `size` variant, `sm`, `md` (the default) or `lg`, typed through class-variance-authority. `Input`, `Textarea`, `Select` and `Combobox` take the control height from `--wp-control-height-*`, with the font size following as on `Button`; `Checkbox` and `Switch` take new `--wp-checkbox-size-sm`/`-lg`, `--wp-switch-width-sm`/`-lg`, `--wp-switch-height-sm`/`-lg` and `--wp-switch-thumb-size-sm`/`-lg` tokens. `md` emits no class, so default rendering is unchanged. New exports: `checkboxVariants`, `switchVariants`, `selectTriggerVariants`, `comboboxTriggerVariants` and the `InputSize`, `CheckboxSize`, `SwitchSize`, `SelectSize` and `ComboboxSize` types. `Textarea` exposes `multiline` (default true). `Input`'s `size` prop replaces the native `size` attribute, a width in characters; set a width through `className`.
- 44bac7a: The display components take variant props, typed through class-variance-authority, and each default is today's look: `Tabs` `variant` (`underline` or `pills`), `Table` `density` (`comfortable` or `compact`), `Menu` and `MenuSub` `density` (`comfortable` or `compact`), `Tooltip` `variant` (`inverted` or `surface`), `EmptyState` `size` (`sm`, `md` or `lg`), `LoadError` `variant` (`banner` or `inline`), `Skeleton` `shape` (`bar` or `circle`) and `OfflineBanner` `tone` (`neutral` or `warning`). `ToastTone` gains `success` and `warning`, tinted from the existing success and warning colours and announced politely. New tokens drive the variants: `--wp-tabs-pill-radius`, `--wp-tabs-pill-active-background`, `--wp-tabs-pill-active-foreground`, `--wp-table-compact-padding-y`/`-x`, `--wp-menu-compact-item-padding-y`/`-x`, `--wp-skeleton-circle-size` and `--wp-empty-state-padding-y-sm`/`-lg`. New exports: `tabsVariants`, `tableVariants`, `toastVariants`, `menuVariants`, `tooltipVariants`, `emptyStateVariants`, `loadErrorVariants`, `skeletonVariants` and `offlineBannerVariants`, with the `TabsVariant`, `TableDensity`, `MenuDensity`, `TooltipVariant`, `EmptyStateSize`, `LoadErrorVariant`, `SkeletonShape` and `OfflineBannerTone` types.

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
