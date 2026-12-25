---
"arcadekit": minor
---

A voice can change while it plays. `voice.rate(value, ms)` glides its speed and pitch, for example for an engine, and `voice.lowpass(hertz, ms)` glides a low-pass filter of its own. A stream changes its speed at once and keeps its pitch. The new option `lowpass` starts a sound muffled. A voice that uses none of them has the same graph as before.

Two fixes: the option `rate` works for a stream, where it did nothing before. A loop stays in step with others when a bus filter or a position joins it.

A driver of your own for `Audio.make` now needs `rate` and `lowpass` on each channel. The options of a channel can have `lowpass`, the cutoff to start with. The trace of `Audio.silent` has the new events `Rate` and `Filter`.
