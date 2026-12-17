---
'@webbpulse/ui': minor
---

The form controls take a `size` variant, `sm`, `md` (the default) or `lg`, typed through class-variance-authority. `Input`, `Textarea`, `Select` and `Combobox` take the control height from `--wp-control-height-*`, with the font size following as on `Button`; `Checkbox` and `Switch` take new `--wp-checkbox-size-sm`/`-lg`, `--wp-switch-width-sm`/`-lg`, `--wp-switch-height-sm`/`-lg` and `--wp-switch-thumb-size-sm`/`-lg` tokens. `md` emits no class, so default rendering is unchanged. New exports: `checkboxVariants`, `switchVariants`, `selectTriggerVariants`, `comboboxTriggerVariants` and the `InputSize`, `CheckboxSize`, `SwitchSize`, `SelectSize` and `ComboboxSize` types. `Textarea` exposes `multiline` (default true). `Input`'s `size` prop replaces the native `size` attribute, a width in characters; set a width through `className`.
