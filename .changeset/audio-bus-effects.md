---
"arcadekit": minor
---

A bus of `Audio.Settings` now takes effects as data: `lowpass`, `compressor`, `reverb` and `sends`. Sends let several buses share one reverb. Without them a bus behaves as before.

`Audio.bus(name).lowpass(hertz, ms)` fades the filter, for example to muffle music behind a pause menu, and `Audio.bus(name).send(to, gain, ms)` fades a send. Run `Audio.bus(name).prepare` to load the impulse response of a reverb, which is silent until then.

A driver of your own for `Audio.make` now needs `effects`, `lowpass`, `send` and `impulse`. The trace of `Audio.silent` has the new events `Effects`, `Lowpass`, `Send` and `Impulse`.
