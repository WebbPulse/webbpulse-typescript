# @webbpulse/ui

## 0.1.0

### Minor Changes

- 86a9db0: First release of `@webbpulse/ui` (PLAT-454): `Button` (variants `primary`, `secondary`, `outline`, `ghost`, `destructive`, `link`; sizes `sm`, `md`, `lg`, `icon`; `asChild` through `@radix-ui/react-slot`; `loading`; `type="button"` by default), `Spinner` (a polite `role="status"` named by its `label`), `Badge` (`neutral`, `primary`, `success`, `warning`, `destructive`, `info`, `outline`), a dependency-free `cn` that joins class names without Tailwind merging, and the `buttonVariants`, `spinnerVariants` and `badgeVariants` class builders. `@webbpulse/ui/tokens.css` declares the `--wp-*` theme variables for light (`:root`, `[data-theme='light']`) and dark (`[data-theme='dark']`, `.dark`), and `@webbpulse/ui/styles.css` styles every primitive from those variables alone, so it works without Tailwind. Runtime dependencies are React and React DOM as peers, the Radix packages pinned exactly and `class-variance-authority` 0.7.1, so the source can be vendored as a plain directory copy.
