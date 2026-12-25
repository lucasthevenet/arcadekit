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

Advance once per tick of what shows them. Pass a point for continuous emission or omit it to age existing particles. All rates, motion and lifetimes use these ticks. Angles use radians. Independent random state resets with `reset()`. Excess births increment `dropped`, and expired rows compact in place. Indices may change. These mutable pools are not state of the game. Create them in `make` of a node of the page, beside the session. Rebuild from recorded events on seek if the effect must match a replay.

```ts
import { Effect, Option, Schema } from "effect"
import { Message, Node, Session } from "arcadekit"

class Crashed extends Message.make("Crashed", { x: Schema.Finite, y: Schema.Finite }) {}

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(0)
    yield* Node.process(x.update(x => x + 3))
    yield* Node.after("1 second", Effect.flatMap(x.get, x => Node.announce(new Crashed({ x, y: 40 }))))
    return { x: x.get }
  })
}) {}
const KartGame = Node.simulation(Kart, { emits: [Crashed] })

class Show extends Node.Service<Show>()("Show", {
  make: Effect.fnUntraced(function*() {
    const smoke = Particles.make({ capacity: 300, rate: 1, lifetime: [20, 40], speed: [0.2, 1], size: [4, 12] })
    const match = yield* Session.add("Match", Session.local(KartGame))
    yield* Node.connect(match.heard(Crashed), at => Effect.sync(() => smoke.burst(at, 60)))
    yield* Node.process(Effect.gen(function*() {
      const x = yield* match.predicted(kart => kart.x)
      smoke.step(Option.isSome(x) ? { x: x.value, y: 40 } : undefined)
    }))
    return { match, smoke }
  })
}) {}
```

Pass `sparks.count, sparks.write` as the final arguments to a vgpu batch, or create a Pixi writer with `sparks.sprite(textureWidth, textureHeight)`. `Trail.forEach` visits samples oldest first with strength from one down to zero. Run `pnpm run test:particles` for browser controls, `pnpm run test:renderers` for GPU integration and `pnpm run bench:particles` for CPU updates and batch writes.
