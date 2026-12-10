---
'@webbpulse/ui': minor
---

Add `Tabs`, `ToastProvider` with `useToast`, `Tooltip` and `Menu` (PLAT-457). `Tabs` takes its tabs as data (`{ value, label, content, count, disabled }`) and works controlled or uncontrolled. `ToastProvider` holds the toasts and `useToast()` raises them through `show`, `error`, `dismiss` and `dismissAll`; info toasts are announced politely and errors assertively. `Tooltip` opens on hover and keyboard focus. `Menu` is a dropdown with `MenuItem`, `MenuLabel` and `MenuSeparator`, navigable with the arrow keys and typeahead. `tokens.css` gains menu, tooltip and toast sizing variables and a toast layer.
