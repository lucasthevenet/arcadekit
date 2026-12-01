---
"arcadekit": minor
---

`arcadekit/Exact` is a new entry, for the math a tick calls in place of what each engine rounds its own way. `Exact.sin` and `Exact.cos` give the same bits in every engine, those of V8's `Math.sin` and `Math.cos` below 2^20 π/2. `Exact.hypot(x, y)` is `Vec2.length`, and `Exact.powInt(base, exponent)` raises to a whole power by squaring, and is `NaN` for any other exponent. `Transform3d.axisAngle` is built on them, as it was. Nothing breaks.
