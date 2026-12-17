---
'@webbpulse/eslint-config': minor
---

Add the `webbpulse-perf` plugin and turn its rules on as errors in `reactConfig`: `no-fetch-in-effect`, `no-interval-polling`, `no-serial-pagination` and `prefer-parallel-reads`. They flag request waterfalls and hand-rolled polling. A product names its own request wrappers with the new `requestCallees` option or the `webbpulse-perf.requestCallees` setting. The plugin is exported as `perfPlugin`, also from the new `./perf` entry point.
