---
"arcadekit": minor
---

`Driver.eachFrame(fn)` calls `fn` once per frame of the display with the real seconds since the frame before, with no app: a menu polls a gamepad or moves a cursor with it. It runs until interrupted, skips the frames of a hidden tab, and leaves no frame requested when it stops. If `fn` throws, it dies with what `fn` threw.
