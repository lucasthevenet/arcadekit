---
"arcadekit": minor
---

A renderer view can blend any value between two ticks, not only one number. `h.between(read, mix)` reads the model as `h.lerp` does. It gives `mix` the value the last tick showed, the value now and how far the display is between them, and returns what `mix` returns.

```ts
import { Quat, Scalar, Vec3 } from "arcadekit/math"

view: h => {
  // A rotation turns the short way round.
  const facing = h.between(m => m.facing, Quat.slerp)
  const at = h.between(m => m.at, Vec3.lerp)
  // Cars come and go, so they are matched by their id.
  const cars = h.between(m => m.cars, (before, now, alpha) => {
    const last = new Map(before.map(car => [car.id, car.x]))
    return now.map(car => ({ ...car, x: Scalar.lerp(last.get(car.id) ?? car.x, car.x, alpha) }))
  })
  // …
}
```

It works everywhere `h.lerp` does: `h.between(Boat, key, b => b.heading, Scalar.lerpAngle)` reads another scene, and `h.predicted.between` and `h.confirmed.between` read the other state of an online session. `mix` sees both values, so it can also return `now` when a thing was put somewhere else.
