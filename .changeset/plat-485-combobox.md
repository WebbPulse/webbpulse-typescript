---
'@webbpulse/ui': minor
---

Add `Combobox`, a searchable select on Radix Popover, and `ComboboxList`, its search field and listbox alone (PLAT-485). Both follow the ARIA combobox pattern: the search field owns the listbox through `aria-controls` and tracks the active option with `aria-activedescendant`; the arrows, Home, End and Enter drive it, and options can be grouped, disabled, indented, given shortcuts, or created from unmatched text. `Combobox` works controlled or uncontrolled in single or `multiple` mode, renders hidden inputs for `name`, and loads options through `loadOptions(query, signal)` with a delay and aborted stale requests. `matchComboboxOption` is the default filter. The package gains a runtime dependency on `@radix-ui/react-popover` 1.3.4.
