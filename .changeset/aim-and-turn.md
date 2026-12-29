---
"arcadekit": minor
---

`Quat.lookRotation` looks along a direction, as an `Option` that is none for a direction of 0, `Quat.rotateTowards` turns at an even rate, `Quat.fromTo` turns one direction to another, `Quat.angleBetween` says how far apart two rotations are, and `Quat.toEuler` reads yaw, pitch and roll. [Aim and turn in space](https://arcadekit.dev/guides/math/#aim-and-turn-in-space) shows how.

**Breaking:** `Quat.fromEuler` takes `{ yaw, pitch, roll }` in place of `{ x, y, z }`. It turns by yaw first, so the horizon stays level. For one angle, write `yaw` for `y`, `pitch` for `x` or `roll` for `z`. For several, multiply a `Quat.fromAxisAngle` for x, y and z in that order.
