---
'@webbpulse/ui': minor
---

Every component that renders an element now takes extra classes, merged after its own through `cn`: `Tooltip` takes `className` for the bubble; `MenuLabel` and `MenuSeparator` take `className` (and `MenuSeparatorProps` is exported); `ConfirmDialog` takes `className` for its panel; `ToastProvider` takes `viewportClassName` and `toastClassName`, and a toast's options take `className`; `ComboboxList` takes `listboxClassName`, and `Combobox` takes `contentClassName` for the popover panel and `listboxClassName` for the listbox.
