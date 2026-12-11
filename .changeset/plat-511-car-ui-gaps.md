---
'@webbpulse/ui': minor
---

Close the parity gaps that kept CarModPicker's local primitives alive (PLAT-511). New `Textarea`, built with `Input` from the new `inputVariants`. `cn` now takes clsx-style dictionaries, arrays and numbers, and `createCn(merge)` builds a merging joiner such as `createCn(twMerge)` without the package depending on tailwind-merge. `ConfirmDialog` takes an external `loading`, a `loadingLabel`, an `error` shown as an alert and a `data-testid`. `Dialog` passes `data-testid` and other DOM attributes to its panel and supports `modal={false}`. `Spinner` gains a `decorative` mode and `xs` and `xl` sizes. `Tabs` gains a `listOnly` mode. `Menu` gains `MenuCheckboxItem` and `MenuSub`. `Select` takes `open`, `defaultOpen` and `onOpenChange`. Everything is backward compatible.
