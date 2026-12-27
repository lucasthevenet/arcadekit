---
"arcadekit": minor
---

`Camera2D.follow` takes a `speed` per second and the seconds since the last call, `dt`, in place of `response`. A camera is now in the same place after a second whether it was moved 30, 60 or 144 times. `response` was a part of the gap per call, so the same value was slow at 30 Hz and stiff at 144 Hz.

```ts
Camera2D.follow(camera, target, { deadZone, speed: 9, dt: 1 / 60 })
```

To keep the feel of a `response` at 60 calls per second, use `-60 * Math.log(1 - response)`: 0.1 becomes 6.3 and 0.2 becomes 13.4. Leave both out for a `response` of 1.
