---
title: "Particle emitters and trails"
topics: [particles]
---

```ts
import { Particles, Trail } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"

const sparks = Particles.make({
  capacity: 2000, lifetime: [16, 35], speed: [1, 4],
  rate: 2.5, size: [6, 0], seed: 91, colors: [0xffaa66, 0x88ffff]
})
const path = Trail.make({ capacity: 40, lifetime: 30, minDistance: 1 })
sparks.burst(Vec2.zero, 40)
sparks.step(Vec2.unitX)
path.step(Vec2.unitX)
```

Advance once per presentation tick. Pass a point for continuous emission or omit it to age existing particles. All rates, motion and lifetimes use these ticks. Angles use radians. Independent random state resets with `reset()`. Excess births increment `dropped`, and expired rows compact in place. Indices may change. Keep these mutable pools outside the simulation model. Rebuild from recorded events on seek if the effect must match a replay.

Pass `sparks.count, sparks.write` as the final arguments to a vgpu batch, or create a Pixi writer with `sparks.sprite(textureWidth, textureHeight)`. `Trail.forEach` visits samples oldest first with strength from one down to zero. Run `pnpm run test:particles` for browser controls, `pnpm run test:renderers` for GPU integration and `pnpm run bench:particles` for CPU updates and batch writes.
