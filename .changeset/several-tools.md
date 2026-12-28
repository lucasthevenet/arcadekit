---
"arcadekit": minor
---

Let several development tools watch one game at once. The inspector and any number of `Profiler.attach` can follow the same page or session. Each sees every tick, and one that stops leaves the others measuring. `Profiler.attach` fails with `Profiler.Unavailable` only when `maxTicks` is not a positive whole number.

**Breaking:** `watch` of a `Session.Running`, of the page of a `Browser.Handle` and of its `Browser.Clock` adds a listener and returns the function that takes it out again. It used to hold one listener, and `undefined` took that out.

| Before | Now |
| --- | --- |
| `handle.clock.watch(listener)` and later `handle.clock.watch(undefined)` | `const stop = handle.clock.watch(listener)` and later `stop()` |
| An error when a second tool watches | Every tool hears the same ticks and frames |
