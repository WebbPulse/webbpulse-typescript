# @webbpulse/ui

Accessible React primitives for WebbPulse applications: `Button`, `Spinner`,
`Badge`, `Dialog` and `ConfirmDialog`, a `cn` class name helper, and a theme of
CSS variables. The components
emit plain `wp-*` class names that `styles.css` styles from the variables alone,
so an application needs no Tailwind to use them. React and React DOM are peer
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
`destructive` or `link`. `size` is `sm`, `md` (the default), `lg` or `icon`,
which is square. The button is `type="button"` unless a `type` is given, so it
never submits a form by accident. `loading` disables it, sets `aria-busy` and
draws a spinner before its content. `asChild` renders the single child element,
such as a router link, with the button's classes and props merged onto it.

## Spinner

A `role="status"` live region named by `label` (default `Loading`). The label is
visually hidden unless `showLabel` is set. `size` is `sm`, `md` (the default) or
`lg`. The ring is hidden from assistive technology.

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
the corner button and `closeLabel` renames it.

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
with `ignoreCase`, case.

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

## cn

`cn(...values)` joins class names with single spaces and drops falsy values. It
does not merge conflicting Tailwind utilities; a class passed through
`className` is appended after the component's own classes.

## Theme

`tokens.css` declares every `--wp-*` variable on `:root` and
`[data-theme='light']`, and overrides the colours on `[data-theme='dark']` and
`.dark`. The theme store in `@webbpulse/app-shell/theme` writes `data-theme`, so
the two work together. To restyle, override the variables after importing the
stylesheet:

```css
:root {
  --wp-color-primary: hsl(160 84% 39%);
  --wp-radius-md: 0.5rem;
}
```

The variables are colours (`--wp-color-*`: background, foreground, muted, border,
input, ring, primary, secondary, accent, destructive, success, warning, info,
with their foreground, hover and soft variants), radii (`--wp-radius-*`), type
(`--wp-font-*`), spacing (`--wp-space-*`), control heights
(`--wp-control-height-*`), the touch target, the focus ring, the disabled
opacity and the motion durations.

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

`@radix-ui/react-dialog`, `-select`, `-tabs`, `-toast`, `-dropdown-menu`,
`-switch`, `-checkbox` and `-tooltip` are already dependencies, for the
primitives that follow. `@radix-ui/react-slot` and `@radix-ui/react-dialog` are
used so far.
