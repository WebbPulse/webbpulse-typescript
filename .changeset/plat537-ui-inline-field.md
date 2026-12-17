---
'@webbpulse/ui': minor
---

`InlineField` renders a `Checkbox` or `Switch` on one line with its label, with `Field`'s hint, error and `required` wiring: the label points at the control, so the control's accessible name is the label text and clicking the label toggles it. The gap comes from the new `--wp-inline-field-gap` token (default `--wp-space-2`), and `InlineFieldProps` is exported. `Field required` now renders the asterisk beside the label element instead of inside it, so the control's accessible name, and `getByLabelText`, match the label text alone; the control still carries `aria-required`, and the field looks the same. Fields that are not required render exactly as before.
