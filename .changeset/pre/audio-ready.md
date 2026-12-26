---
"arcadekit": minor
---

`WebAudio.unlockOn` now yields an effect that waits until a gesture has unlocked the device. Fork it in the same scope to start title music as soon as the browser allows sound. It completes at once when the device already runs, and never completes if the scope closes first.

A tap on a touch screen now unlocks audio. The browser can leave the attempt made on `pointerdown` pending forever, and `unlockOn` used to ignore the `click` that followed. Every gesture now tries again until one succeeds.
