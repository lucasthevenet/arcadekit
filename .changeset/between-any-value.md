---
"arcadekit": minor
---

A renderer view can blend any value between two ticks, not only one number. `h.between(read, mix)` reads the node as `h.lerp` does. It gives `mix` the value the last tick showed, the value now and how far the display is between them, and returns what `mix` returns.

```ts
import { Quat, Vec3 } from "arcadekit/math"

const DroneView = Three.node(Drone, h => {
  // A rotation turns the short way round.
  const facing = h.between(drone => drone.facing, Quat.slerp)
  const at = h.between(drone => drone.at, Vec3.lerp)
  return h.box("drone", { position: [at.x, at.y, at.z], quaternion: [facing.x, facing.y, facing.z, facing.w] })
})
```

`mix` sees both values, so it can also return `now` when a thing was put somewhere else.
