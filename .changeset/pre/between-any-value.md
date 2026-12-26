---
"arcadekit": minor
---

A node that draws can blend any value between two ticks, not only one number. `Node.between(value, mix)` gives `mix` the value the last tick showed, the value now and how far the display is between them, and returns what `mix` returns.

```ts
import { Quat, Vec3 } from "arcadekit/math"

class DroneView extends Node.Service<DroneView>()("DroneView", {
  make: Effect.fnUntraced(function*(drone: Node.Observed<typeof Drone>) {
    // A rotation turns the short way round.
    const rotation = Node.between(drone.facing, Quat.slerp), at = Node.between(drone.at, Vec3.lerp)
    yield* Node3D.bind(Effect.map(Effect.all({ at, rotation }), ({ at, rotation }) => ({ ...at, rotation })))
    yield* Draw3D.Box.add("Body", {})
  })
}) {}
```

`mix` sees both values, so it can also return `now` when a thing was put somewhere else.
