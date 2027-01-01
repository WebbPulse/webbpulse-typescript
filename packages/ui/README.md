# @webbpulse/ui

Accessible React primitives for WebbPulse applications: `Button`, `Spinner`,
`Badge`, `Dialog`, `ConfirmDialog`, `Table`, `Switch`, `Checkbox`, `Field`, `InlineField`,
`Input`, `DateInput`, `Select`, `Combobox` with `ComboboxList`, `Tabs`, `ToastProvider` with `useToast`, `Tooltip`,
`Menu`, `ThemeToggle`, `CopyButton` with `useCopy`, `Skeleton` with `SkeletonRegion`, `EmptyState`,
`LoadError` and `OfflineBanner`, a `cn` class name helper, and a theme of CSS variables. The components
emit plain `wp-*` class names that `styles.css` styles from the variables alone
(except the `wp-skeleton*` slots, which each product styles itself), so an
application needs no Tailwind to use them. React and React DOM are peer
dependencies.

## Why

CarModPicker and Standupless each wrote their own button, spinner and badge,
with different prop sets and different Tailwind token vocabularies, and the
frontends without Tailwind (Omnissiah, Flagvane) had none. A stylesheet driven
by CSS variables serves all of them: a Tailwind application maps the same
variables into its theme, and the rest import one CSS file.

## Usage

```tsx
import '@webbpulse/ui/styles.css';
import { Badge, Button, Spinner } from '@webbpulse/ui';

<Button variant="secondary" size="sm" onClick={save} loading={saving}>
  Save
</Button>;
<Button asChild variant="link">
  <a href="/settings">Settings</a>
</Button>;
<Spinner label="Loading issues" />;
<Badge variant="success">Resolved</Badge>;
```

`styles.css` imports `tokens.css`. Import `@webbpulse/ui/tokens.css` on its own
to get the variables without the component rules.

## Button

`variant` is `primary` (the default), `secondary`, `outline`, `ghost`,
`destructive`, `destructive-outline`, `inverse` or `link`.
`destructive-outline` is the quieter destructive action: bordered, on the
surface, with destructive text and a destructive-soft hover. `inverse` is a
quiet button for dark surfaces such as code blocks. `size` is `sm`, `md` (the
default), `lg` or `icon`, which is square; the font size follows it, `xs` at
`sm` and `md` at `lg`. The button is `type="button"` unless a `type` is given,
so it never submits a form by accident. `loading` disables it, sets `aria-busy`
and draws a spinner before its content; with `busyLabel` the spinner is a
`role="status"` announcing that label, otherwise it is hidden from assistive
technology. `asChild` renders the single child element, such as a router link,
with the button's classes and props merged onto it.

## Spinner

A `role="status"` live region named by `label` (default `Loading`). The label is
visually hidden unless `showLabel` is set. `size` is `xs`, `sm`, `md` (the
default), `lg` or `xl`. The ring is hidden from assistive technology, and
`decorative` renders the ring alone, with no status role or label, for a spinner
beside text that already says what is loading. Its moving arc takes
`--wp-spinner-indicator`, the current text colour by default; set it to, say,
`var(--wp-color-primary)` to colour the ring.

## Badge

A tinted pill. `variant` is `neutral` (the default), `primary`, `success`,
`warning`, `destructive`, `info` or `outline`.

## Dialog

A modal on Radix Dialog. It traps focus, closes on Escape, an outside click or
the corner close button, and returns focus on close to whatever held it when the
dialog opened. Control it with `open` and `onOpenChange`, or leave it
uncontrolled with a `trigger` element (and `defaultOpen`). `title` names the
dialog and `description` describes it; `hideTitle` keeps the name but hides it
visually. `size` is `sm`, `md` (the default), `lg` or `xl`. `footer` holds the
actions, and `DialogClose` wraps one so it closes the dialog. `hideClose` drops
the corner button and `closeLabel` renames it. `modal={false}` drops the
overlay and the focus trap and leaves the page behind interactive. Other DOM
attributes, such as `data-testid` or `id`, go to the panel.

```tsx
<Dialog
  trigger={<Button>Rename</Button>}
  title="Rename project"
  footer={
    <>
      <DialogClose>
        <Button variant="outline">Cancel</Button>
      </DialogClose>
      <Button type="submit" form="rename">
        Save
      </Button>
    </>
  }
>
  <form id="rename">...</form>
</Dialog>
```

## ConfirmDialog

A yes-or-no question in a small Dialog. `children` says what confirming does,
`variant="destructive"` makes the confirm button red, and `confirmLabel` and
`cancelLabel` name the buttons. `onConfirm` may return a promise: both buttons
disable until it settles, the dialog closes when it resolves and stays open when
it rejects, so the caller can show its error. `onCancel` runs on Cancel, Escape
or an outside click. `confirmation` asks the user to type a phrase first; the
confirm button stays disabled until it matches, ignoring surrounding space and,
with `ignoreCase`, case. `loading` holds it busy from outside, for a caller
that tracks the action itself: the confirm button shows its spinner, both
buttons disable and the dialog cannot be dismissed. `loadingLabel` replaces the
confirm text while busy, `error` shows an alert above the buttons, and
`data-testid` and `className` go to the panel.

```tsx
<ConfirmDialog
  trigger={<Button variant="destructive">Delete workspace</Button>}
  title="Delete workspace?"
  variant="destructive"
  confirmLabel="Delete"
  confirmation={{ expected: workspace.slug, label: `Type ${workspace.slug}` }}
  onConfirm={() => deleteWorkspace(workspace.id)}
>
  Every project and issue in it is deleted after 30 days.
</ConfirmDialog>
```

## Table

A data table generic over its row type. `columns` are `{ key, header, cell,
align }`, and optionally `width` (a CSS length on the header cell),
`verticalAlign` (`top`, `middle` or `bottom` for the body cells), `className`
(for the header and body cells) and `cellClassName(row)` (for one row's cell);
a column with `sortable: true` also takes a `sortValue(row)` (a string,
ordered by locale, or a number) and gets a header button that sorts ascending,
then flips direction, with `aria-sort` on its header cell. Sorting works
uncontrolled (`defaultSort`) or controlled (`sort` and `onSortChange`). `rowKey`
gives each row a stable key, `label` names the table, and `emptyState` replaces
`Nothing to show.` when there are no rows. Every row renders; there is no
virtualisation. `density` is `comfortable` (the default) or `compact`, which
pads the header and body cells from `--wp-table-compact-padding-y` and
`--wp-table-compact-padding-x`; the classes come from `tableVariants`, and the
type is `TableDensity`.

```tsx
<Table
  label="Scopes"
  rows={scopes}
  rowKey={(scope) => scope.id}
  columns={[
    {
      key: 'name',
      header: 'Name',
      cell: (s) => s.name,
      sortable: true,
      sortValue: (s) => s.name,
    },
    { key: 'agents', header: 'Agents', cell: (s) => s.agents, align: 'end' },
  ]}
  emptyState="No scopes yet."
/>
```

## Field, Input, Select, Switch and Checkbox

`Field` renders a label, a hint and an error around a control, and hands the
control the `id`, `aria-describedby`, `aria-invalid` and `aria-required` that
wire them together through a render function. The error is a `role="alert"`,
so it is announced when it appears:

```tsx
<Field
  label="Priority"
  hint="Sets the triage order."
  error={errors.priority}
  required
>
  {(control) => (
    <Select
      {...control}
      options={priorities}
      value={priority}
      onValueChange={setPriority}
    />
  )}
</Field>
```

`required` sets `aria-required` on the control and shows an asterisk beside
the label, outside the label element, so the control's accessible name (and
`getByLabelText`) is the label text alone.

`InlineField` takes the same props and puts a `Checkbox` or `Switch` on one line
with its label, spaced by `--wp-inline-field-gap`. The label points at the
control, so it names it and clicking it toggles the control:

```tsx
<InlineField label="Email me updates" hint="At most once a week.">
  {(control) => (
    <Switch {...control} checked={notify} onCheckedChange={setNotify} />
  )}
</InlineField>
```

`Input` is a native input and `Textarea` a native textarea with the same look,
both built from `inputVariants` (`multiline` adds the textarea's height). `Select` is Radix Select behind one component:
`options` (`{ value, label, disabled }`, with non-empty values), `value` or
`defaultValue`, `onValueChange`, `placeholder`, `name`, `required` and
`disabled`, and its listbox's `open` with `onOpenChange`, or `defaultOpen`. `Switch` (`role="switch"`) and `Checkbox` (`role="checkbox"`, with
`indeterminate`) are Radix Switch and Checkbox and take their props:
`checked` or `defaultChecked`, `onCheckedChange`, `disabled`, `name` and `id`.
Each works controlled or uncontrolled.

Every form control takes `size`: `sm`, `md` (the default) or `lg`. On `Input`,
`Textarea`, `Select` and `Combobox` it picks the control height from
`--wp-control-height-sm`, `-md` or `-lg`, with the font size following as on
`Button` (`xs` at `sm`, `md` at `lg`); a multiline `Textarea` keeps its own
height and takes only the font size. On `Checkbox` it picks
`--wp-checkbox-size-sm`, `-size` or `-size-lg`, and on `Switch` the matching
`--wp-switch-width-*`, `--wp-switch-height-*` and `--wp-switch-thumb-size-*`.
`md` emits no class, so the default rendering is unchanged. The class names come
from `inputVariants`, `selectTriggerVariants`, `comboboxTriggerVariants`,
`checkboxVariants` and `switchVariants`, and the size types are `InputSize`,
`SelectSize`, `ComboboxSize`, `CheckboxSize` and `SwitchSize`. `Input` replaces
the native `size` attribute, a width in characters, with this variant; set a
width through `className`. `Textarea` takes `multiline` (default true); `false`
drops the minimum height and resize handle and gives it `Input`'s height.

```tsx
<Input size="sm" aria-label="Filter" />
<Select size="lg" options={priorities} aria-label="Priority" />
<Switch size="sm" aria-label="Notify me" />
```

`DateInput` is a native date box for a `value` that follows late, such as one
held in the address or read from a server. It keeps what is typed until focus
leaves, and calls `onValueChange` with a `YYYY-MM-DD` day once its year has four
digits, or with `''` when it is cleared. A half typed date is never reported, and
Enter does not submit it. `max` defaults to `9999-12-31`:

```tsx
<DateInput aria-label="Digest date" value={day} onValueChange={setDay} />
```

## Combobox and ComboboxList

`Combobox` is a searchable select on Radix Popover. Its trigger is a button
that opens a popover holding a search field and a listbox in the ARIA combobox
pattern: the field is `role="combobox"`, owns the `role="listbox"` through
`aria-controls`, and marks the active option with `aria-activedescendant`
while focus stays in the field. Typing filters; the up and down arrows move,
wrapping and skipping disabled options; Home and End jump; Enter picks; Escape
closes and returns focus to the trigger.

It chooses one value (`value` or `defaultValue` as a string or `null`,
`onValueChange`, and `clearable` to let a second pick clear it) or, with
`multiple`, several (`value` or `defaultValue` as a list; picking toggles and
the popover stays open). `open`, `defaultOpen` and `onOpenChange` control the
popover. `name` renders a hidden input per chosen value for form submission,
and the trigger takes `id`, `aria-describedby`, `aria-invalid` and
`aria-required` from a `Field`.

Options are `{ value, label }` plus optional `icon`, `detail`, `group`,
`keywords`, `shortcut`, `disabled`, `indent` and `exclusive`. The default
filter, `matchComboboxOption`, matches the label, detail, group and keywords
without regard to case; pass `filter` to replace it, or `false` to keep every
option. `onCreate` adds a create row for text that matches no label.

```tsx
<Field label="Category">
  {(control) => (
    <Combobox
      {...control}
      label="Category"
      options={categories}
      value={categoryId}
      onValueChange={setCategoryId}
      placeholder="Pick a category"
    />
  )}
</Field>
```

For options read from a server, pass `loadOptions(query, signal)` instead of
filtering client side. It runs when the popover opens and again `loadDelay`
milliseconds (200 by default) after typing stops; the previous request's
`signal` is aborted. A rejection shows `errorMessage`. `options` given
alongside it name the initially chosen values.

```tsx
<Combobox
  label="Manufacturer"
  loadOptions={(query, signal) => searchManufacturers(query, { signal })}
  onCreate={createManufacturer}
  value={manufacturerId}
  onValueChange={setManufacturerId}
/>
```

`ComboboxList` is the search field and listbox alone, for a picker inside a
popover or command palette of an application's own. It takes `selected` and
`onSelect` rather than a value, and adds `onSelectOnly` (an Alt pick),
`leadOption` (an option read from the search text, such as a typed date),
`onQueryChange`, `loading`, `error` and `footer`. `className` goes to its root
and `listboxClassName` to the listbox. On `Combobox`, `className` goes to the
trigger, `contentClassName` to the popover panel and `listboxClassName` to the
listbox inside it.

## Tabs

`Tabs` is generic over its tab values and takes the tabs as data: `{ value,
label, content, count, disabled }`, plus a required `label` for the tablist. It
works controlled (`value`, `onValueChange`) or uncontrolled (`defaultValue`,
which defaults to the first tab). The arrow keys, Home and End move between
tabs and select as they go, skipping disabled ones. With `listOnly` it renders
the tab list alone, from tabs without `content`, for a filter whose results the
page renders itself. `variant` is `underline` (the default), a bar under the
selected tab, or `pills`, which drops the list's rule and fills the selected tab
from `--wp-tabs-pill-active-background` and `--wp-tabs-pill-active-foreground`,
rounded by `--wp-tabs-pill-radius`. The classes come from `tabsVariants`, and
the type is `TabsVariant`.

```tsx
<Tabs
  label="Issue views"
  tabs={[
    { value: 'open', label: 'Open', count: 4, content: <OpenIssues /> },
    { value: 'closed', label: 'Closed', content: <ClosedIssues /> },
  ]}
/>
```

## Toast

Mount one `ToastProvider` near the root, then raise toasts from anywhere
beneath it with `useToast()`, which returns `show(message, options)`,
`error(message, options)`, `dismiss(id)` and `dismissAll()`. The options are
`tone` (`info`, `success`, `warning` or `error`), `description`, `action`
(`{ label, onClick }`) and `duration`, plus `className` for that one toast.
`info` is the plain look; `success`, `warning` and `error` tint the border and
background from `--wp-color-success`, `--wp-color-warning` and
`--wp-color-destructive` and their `-soft` pairs. Error toasts are announced
assertively and every other tone politely. The classes come from
`toastVariants`, and the type is `ToastTone`.
F8 moves focus to the toast region, and a toast pauses its timer while hovered
or focused. The provider takes `duration` (default 5000), `limit` (default 3)
and `label` for the region (default `Notifications`), and `viewportClassName`
and `toastClassName` for extra classes on the region and on every toast.

```tsx
const toast = useToast();
toast.show('Issue archived', { action: { label: 'Undo', onClick: restore } });
toast.show('Settings saved', { tone: 'success' });
toast.error('Save failed');
```

## Tooltip

`Tooltip` wraps one focusable element and opens when it is hovered or gains
keyboard focus, closing on Escape, blur or pointer leave. It takes `text`,
`side`, `delayDuration` (default 300), `className` for the bubble and an
optional controlled `open` with `onOpenChange`. `variant` is `inverted` (the
default), drawn in the foreground colour, or `surface`, drawn like a menu on the
surface colour with a border and shadow; the classes come from
`tooltipVariants`, and the type is `TooltipVariant`. It carries its own provider. A tooltip describes its control,
so an icon-only button still needs its own `aria-label`.

```tsx
<Tooltip text="Copy link">
  <Button size="icon" aria-label="Copy link">
    <CopyIcon />
  </Button>
</Tooltip>
```

## Menu

`Menu` is a dropdown menu on Radix DropdownMenu. It takes a `trigger` element,
a required `label`, `align` (`start` or `end`) and an optional controlled
`open` with `onOpenChange`. Its children are `MenuItem` (`onSelect`,
`disabled`, `destructive`, `textValue`), `MenuCheckboxItem` (`checked`,
`onCheckedChange`, `keepOpen` to stay open after a toggle), `MenuSub` (a nested
menu under a `label` item, opened with hover, a click or the right arrow),
`MenuLabel` and `MenuSeparator`. `Menu`, each item, `MenuSub`, `MenuLabel`
and `MenuSeparator` take `className`. `Menu` and `MenuSub` take `density`,
`comfortable` (the default) or `compact`, which pads the items from
`--wp-menu-compact-item-padding-y` and `--wp-menu-compact-item-padding-x`; the
classes come from `menuVariants`, and the type is `MenuDensity`. The trigger opens it with a click, Enter, Space or the down arrow; the arrow keys,
Home, End and typeahead move through the items; Escape closes it and returns
focus to the trigger.

```tsx
<Menu label="Issue actions" trigger={<Button variant="ghost">Actions</Button>}>
  <MenuItem onSelect={rename}>Rename</MenuItem>
  <MenuCheckboxItem checked={pinned} onCheckedChange={setPinned}>
    Pinned
  </MenuCheckboxItem>
  <MenuSub label="Priority">
    <MenuItem onSelect={() => setPriority('high')}>High</MenuItem>
    <MenuItem onSelect={() => setPriority('low')}>Low</MenuItem>
  </MenuSub>
  <MenuSeparator />
  <MenuItem destructive onSelect={remove}>
    Delete
  </MenuItem>
</Menu>
```

## ThemeToggle

`ThemeToggle` is an icon button showing the chosen theme (a sun, a moon or a
monitor) that calls the store's `toggle` when pressed. It takes a `store` with
`subscribe`, `getSnapshot`, `getServerSnapshot` and `toggle`, which the
`ThemeStore` from `@webbpulse/app-shell/theme` satisfies, so the cycle is the store's
`modes`. Its name defaults to `Light theme`, `Dark theme` or
`System theme (dark)`; pass `getLabel` to change it. The package does not
depend on app-shell.

```tsx
<ThemeToggle store={themeStore} />
```

## CopyButton and useCopy

`useCopy({ resetAfter, onError })` returns `{ status, copied, copy }`:
`copy(text)` writes to the clipboard, resolves whether it took, and holds
`status` at `copied` or `failed` for `resetAfter` milliseconds (default 1500).
`CopyButton` wraps it: it copies `value`, reads `label`, `copiedLabel` or
`failedLabel` in place with a polite announcement, names itself `Copy <subject>`
when given a `subject`, and calls `onCopied(took)` and `onCopyError(error)`.

```tsx
<CopyButton value={token} subject="API key" onCopyError={reportError} />
```

## Skeleton, EmptyState, LoadError and OfflineBanner

`Skeleton` is an unstyled placeholder slot: a decorative `span` (or, with
`asChild`, its single child) hidden from assistive technology, carrying the
`wp-skeleton` class and `data-slot="skeleton"` plus any `className` and
`style`. The package ships no CSS for it, so it has no colour, size or
animation until the product styles `.wp-skeleton` or `[data-slot="skeleton"]`
in its own design. `SkeletonRegion` wraps the content that is loading: it sets
`aria-busy` from `busy` (true by default), carries `data-slot="skeleton-region"`,
and while busy appends an optional visually hidden `label`; `asChild` makes its
single child the region. `SkeletonRows` is a busy `role="status"` named by
`label` with `count` rows of unstyled `wp-skeleton-title` and `wp-skeleton-meta`
placeholders inside `wp-skeleton-row`. `EmptyState` centres a `message` with
an optional `title`, decorative `icon` and `action`. `LoadError` announces `message` as an alert
with a `Retry` button calling `onRetry`, busy while `retrying`. `OfflineBanner`
is a polite status fixed at the foot of the window, shown only while offline:
pass `online` from `@webbpulse/api-client`'s confirmed signal, or leave it out
to follow `navigator.onLine` through `useBrowserOnline`.

`Skeleton` takes `shape`, `bar` or `circle`, which adds the
`wp-skeleton--circle` hook for an avatar placeholder. The others take a
variant, and each default is the look above. `EmptyState` takes `size`, `sm`,
`md` or `lg`, which sets its vertical padding from `--wp-empty-state-padding-y-sm`, `--wp-space-8` or
`--wp-empty-state-padding-y-lg`. `LoadError` takes `variant`, `banner` (boxed in
the destructive tint) or `inline` (the text and button with no box).
`OfflineBanner` takes `tone`, `neutral` (the surface colour with a warning
title) or `warning` (tinted with `--wp-color-warning` and
`--wp-color-warning-soft`). The classes come from `skeletonVariants`,
`emptyStateVariants`, `loadErrorVariants` and `offlineBannerVariants`, and the
types are `SkeletonShape`, `EmptyStateSize`, `LoadErrorVariant` and
`OfflineBannerTone`.

```tsx
{
  error ? (
    <LoadError message="Could not load issues." onRetry={refetch} />
  ) : loading ? (
    <SkeletonRegion label="Loading issues">
      <Skeleton className="issue-title-placeholder" />
    </SkeletonRegion>
  ) : (
    <EmptyState message="No issues yet." action={<Button>New issue</Button>} />
  );
}
<OfflineBanner online={online} />;
```

## cn

`cn(...values)` joins class names as clsx does: strings, truthy numbers,
dictionary keys whose values are truthy (`{ 'is-active': active }`) and nested
arrays, with falsy values and booleans dropped. It does not merge conflicting
Tailwind utilities, so the package stays free of a CSS framework dependency; a
class passed through `className` is appended after the component's own classes.

A product that composes Tailwind classes builds its own merging `cn` from it in
one line, instead of keeping a local clsx and tailwind-merge helper:

```ts
import { createCn } from '@webbpulse/ui';
import { twMerge } from 'tailwind-merge';

export const cn = createCn(twMerge);
```

## Theme

The package provides behaviour and accessibility; every visual value comes from a
`--wp-*` token, and each product ships its own theme. `tokens.css` is a neutral
grayscale fallback, not a brand: the primary, ring and info colours are grays,
and only the destructive, success and warning tones keep a hue, because they
carry meaning.

`tokens.css` declares every token on `:root` and `[data-theme='light']`, and
overrides the colours on `[data-theme='dark']` and `.dark`. The theme store in
`@webbpulse/app-shell/theme` writes `data-theme`, so the two work together.

Both blocks sit in the `wp-tokens` cascade layer, so any unlayered rule a
product writes beats them, whatever its selector. A product theme:

1. Sets its light values on `:root`, without a layer.
2. Sets its dark values on its dark selector (`[data-theme='dark']`, `.dark`, or
   both), without a layer. A token the theme sets on `:root` keeps that value in
   dark mode unless the dark selector sets it again; the package's dark palette
   no longer shows through.
3. Puts its theme in a layer only if that layer is declared after `wp-tokens`,
   for example `@layer wp-tokens, theme;`.

```css
@import '@webbpulse/ui/styles.css';

:root {
  --wp-color-primary: hsl(160 84% 30%);
  --wp-color-primary-foreground: hsl(0 0% 100%);
  --wp-color-ring: hsl(160 84% 30%);
  --wp-radius-md: 0.5rem;
}

[data-theme='dark'],
.dark {
  --wp-color-primary: hsl(160 70% 45%);
  --wp-color-primary-foreground: hsl(0 0% 4%);
  --wp-color-ring: hsl(160 70% 45%);
}
```

`styles.css` hard-codes no colour, length, line height or opacity: each is one
of these tokens, so a product theme can set every one.

### With Tailwind

The class names and variables are the same with Tailwind. Map the variables into
the theme to get utilities such as `bg-primary` that match the components:

```css
@import 'tailwindcss';
@import '@webbpulse/ui/styles.css';

@theme inline {
  --color-background: var(--wp-color-background);
  --color-foreground: var(--wp-color-foreground);
  --color-primary: var(--wp-color-primary);
  --color-primary-foreground: var(--wp-color-primary-foreground);
  --color-destructive: var(--wp-color-destructive);
  --color-border: var(--wp-color-border);
  --color-ring: var(--wp-color-ring);
}
```

`buttonVariants`, `spinnerVariants` and `badgeVariants` return the class names
for given variants, so Tailwind markup of an application's own can take the same
look.

## Theme contract

These are every token `tokens.css` defines. A product theme sets the ones its
brand needs on `:root` and on its dark selector; the rest fall back to the
neutral defaults. `src/contract.test.ts` fails when a token is added to
`tokens.css` without a line here.

### Color

Set these on both `:root` and the dark selector.

- `--wp-color-background`: the page and control background.
- `--wp-color-foreground`: body text and icons.
- `--wp-color-muted`: hovered rows and other quiet fills.
- `--wp-color-muted-foreground`: hints, placeholders and secondary text.
- `--wp-color-border`: borders of surfaces, tables, menus and dialogs.
- `--wp-color-input`: borders of inputs, selects, checkboxes and switches.
- `--wp-input-border-hover`: the input border on hover, unless disabled or invalid.
- `--wp-tabs-pill-active-background`: the fill of the selected `pills` tab.
- `--wp-tabs-pill-active-foreground`: the text of the selected `pills` tab.
- `--wp-color-ring`: the focus outline; keep it at 3:1 against the background.
- `--wp-color-primary`: primary buttons, checked controls and links.
- `--wp-color-primary-foreground`: text on primary; keep it at 4.5:1 against primary.
- `--wp-color-primary-hover`: primary buttons on hover.
- `--wp-color-primary-soft`: the primary badge background.
- `--wp-color-secondary`: secondary buttons.
- `--wp-color-secondary-foreground`: text on secondary buttons.
- `--wp-color-secondary-hover`: secondary buttons on hover.
- `--wp-color-accent`: highlighted menu, select and combobox items.
- `--wp-color-accent-foreground`: text on highlighted items.
- `--wp-color-destructive`: destructive buttons, errors and invalid borders.
- `--wp-color-destructive-foreground`: text on destructive buttons.
- `--wp-color-destructive-hover`: destructive buttons on hover.
- `--wp-color-destructive-soft`: error banners and the destructive badge background.
- `--wp-color-destructive-border`: borders of error banners.
- `--wp-color-success`: success text and toast borders.
- `--wp-color-success-soft`: success badge and toast backgrounds.
- `--wp-color-warning`: warning text and borders.
- `--wp-color-warning-soft`: warning badge, toast and banner backgrounds.
- `--wp-color-info`: info badge text.
- `--wp-color-info-soft`: info badge background.
- `--wp-color-overlay`: the dialog backdrop.
- `--wp-color-surface`: raised surfaces: dialogs, menus, toasts and popovers.
- `--wp-color-inverse-foreground`: text of the `inverse` button on dark surfaces.
- `--wp-color-inverse-muted-foreground`: the resting `inverse` button text.
- `--wp-color-inverse-hover`: the `inverse` button background on hover.
- `--wp-spinner-indicator`: the spinner's moving arc.

### Font

- `--wp-font-sans`: the font family of every component.
- `--wp-font-size-xs`: badges, hints and small labels.
- `--wp-font-size-sm`: controls, menus, tables and most text.
- `--wp-font-size-md`: dialog titles and large controls.
- `--wp-font-weight-medium`: labels, buttons and titles.
- `--wp-font-weight-semibold`: dialog titles.
- `--wp-line-height-normal`: running text.
- `--wp-line-height-none`: buttons, checkbox marks and the toast close.

### Radius

- `--wp-radius-sm`: checkboxes and menu items.
- `--wp-radius-md`: buttons, inputs and banners.
- `--wp-radius-lg`: dialogs, tables and toasts.
- `--wp-radius-full`: badges, switches and circles.

### Spacing

- `--wp-space-1`: the tightest gaps, inside badges and menu items.
- `--wp-space-2`: gaps between a control and its label or icon.
- `--wp-space-3`: control and cell padding.
- `--wp-space-4`: surface padding and gaps between fields.
- `--wp-space-6`: dialog and empty-table padding.
- `--wp-space-8`: the largest padding and the toast offset.

### Control sizes

- `--wp-control-height-sm`: `sm` buttons, inputs, selects and comboboxes.
- `--wp-control-height-md`: the default control height.
- `--wp-control-height-lg`: `lg` controls.
- `--wp-touch-target`: the minimum hit area on coarse pointers.
- `--wp-border-width`: every border, and the menu separator's thickness.
- `--wp-focus-ring-width`: the focus outline's thickness.
- `--wp-focus-ring-offset`: the gap between a control and its focus outline.
- `--wp-disabled-opacity`: the opacity of disabled controls and items.
- `--wp-icon-size`: icons in buttons, the theme toggle and the menu indicator slot.
- `--wp-icon-size-lg`: the empty-state icon.

### Shadows

Set this on both `:root` and the dark selector.

- `--wp-shadow-overlay`: dialogs, menus, popovers, toasts and the offline banner.

### Motion

- `--wp-transition-duration`: hover, focus and switch transitions.
- `--wp-spinner-duration`: one spinner turn.

### Z-index

- `--wp-z-overlay`: dialogs, menus, popovers and tooltips.
- `--wp-z-toast`: the toast viewport and offline banner, above overlays.

### Component dimensions

- `--wp-spinner-stroke-width`: the spinner ring's thickness.
- `--wp-spinner-size-xs`: the `xs` spinner.
- `--wp-spinner-size-sm`: the `sm` spinner.
- `--wp-spinner-size-md`: the `md` spinner.
- `--wp-spinner-size-lg`: the `lg` spinner.
- `--wp-spinner-size-xl`: the `xl` spinner.
- `--wp-switch-width`: the default switch track width.
- `--wp-switch-height`: the default switch track height.
- `--wp-switch-thumb-size`: the default switch thumb.
- `--wp-switch-width-sm`: the `sm` switch track width.
- `--wp-switch-height-sm`: the `sm` switch track height.
- `--wp-switch-thumb-size-sm`: the `sm` switch thumb.
- `--wp-switch-width-lg`: the `lg` switch track width.
- `--wp-switch-height-lg`: the `lg` switch track height.
- `--wp-switch-thumb-size-lg`: the `lg` switch thumb.
- `--wp-switch-thumb-offset`: the gap between the switch thumb and its track.
- `--wp-checkbox-size`: the default checkbox.
- `--wp-checkbox-size-sm`: the `sm` checkbox.
- `--wp-checkbox-size-lg`: the `lg` checkbox.
- `--wp-inline-field-gap`: the gap between an `InlineField` control and its label.
- `--wp-badge-height`: the badge height.
- `--wp-textarea-min-height`: the multiline input's minimum height.
- `--wp-tabs-indicator-width`: the active tab's underline.
- `--wp-tabs-pill-radius`: the corners of a `pills` tab.
- `--wp-empty-state-max-width`: the empty-state message's maximum width.
- `--wp-empty-state-padding-y-sm`: the `sm` empty state's vertical padding.
- `--wp-empty-state-padding-y-lg`: the `lg` empty state's vertical padding.
- `--wp-table-compact-padding-y`: a `compact` table's vertical cell padding.
- `--wp-table-compact-padding-x`: a `compact` table's horizontal cell padding.
- `--wp-menu-compact-item-padding-y`: a `compact` menu's vertical item padding.
- `--wp-menu-compact-item-padding-x`: a `compact` menu's horizontal item padding.
- `--wp-select-max-height`: the tallest a select or combobox list grows.
- `--wp-menu-min-width`: the narrowest a menu shrinks.
- `--wp-tooltip-max-width`: the widest a tooltip grows.
- `--wp-toast-width`: the toast viewport's width.
- `--wp-dialog-width-sm`: the `sm` dialog's maximum width.
- `--wp-dialog-width-md`: the `md` dialog's maximum width.
- `--wp-dialog-width-lg`: the `lg` dialog's maximum width.
- `--wp-dialog-width-xl`: the `xl` dialog's maximum width.

## Vendoring contract

Omnissiah's self-installable core cannot install from CodeArtifact, so it copies
`src/` as a plain directory. The package keeps that working:

- The only runtime dependencies are React and React DOM as peers, the
  `@radix-ui/*` packages and `class-variance-authority`, each pinned exactly. A
  vendoring application installs those from the public registry.
- Nothing in `src/` imports another `@webbpulse/*` package, or anything else
  that needs CodeArtifact. `cn` is written here rather than taken from `clsx`
  and `tailwind-merge` for that reason.
- The theme is the two stylesheets in `src/`; no Tailwind preset or build step
  is needed.

`src/contract.test.ts` enforces the first two points, and checks that every
`wp-*` class the source names has a rule in `styles.css`, so a change that breaks
vendoring fails CI here rather than in the copy.

## Radix

The components use `@radix-ui/react-slot`, `-dialog`, `-select`, `-switch`,
`-checkbox`, `-tabs`, `-toast`, `-tooltip`, `-dropdown-menu` and `-popover`.
