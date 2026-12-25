---
"arcadekit": minor
---

A voice can change while it plays. `voice.rate(value, ms)` glides its speed and pitch, for example for an engine, and `voice.lowpass(hertz, ms)` glides a low-pass filter of its own. The new option `lowpass` starts a sound muffled. A voice that uses none of them has the same graph as before.

A driver of your own for `Audio.make` now needs `rate` and `lowpass` on each channel. The trace of `Audio.silent` has the new events `Rate` and `Filter`.
