---
title: "Particle emitters and trails"
topics: [particles]
---

Sparks, smoke and dust are too many to be a node each. One node emits them all. Add `Draw2D.Particles` to a node of the page, and they are born where that node is. Then they stay behind in the picture, whatever carries the node.

```ts
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Draw2D } from "arcadekit/browser"

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 40 })
    const speed = yield* Node.state(180)
    const crashed = yield* Node.signal()
    yield* Node.process(Effect.gen(function*() {
      const step = (yield* speed.get) * (yield* Node.delta)
      yield* place.update(at => ({ ...at, x: at.x + step }))
    }))
    yield* Node.after("2 seconds", Effect.andThen(crashed.emit(), Node.free))
    return { speed: speed.get, crashed }
  })
}) {}

class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    yield* Draw2D.Rect.add("Body", { x: -8, y: -4, width: 16, height: 8, fill: "tomato" })
    const smoke = yield* Draw2D.Particles.add("Smoke", {
      capacity: 300, rate: Effect.map(kart.speed, speed => speed / 240),
      lifetime: [20, 40], speed: [0.2, 1], size: [4, 12], colors: [0x777777, 0x999999]
    })
    const sparks = yield* Draw2D.Particles.add("Sparks", {
      capacity: 100, lifetime: [16, 35], speed: [1, 4], size: [3, 0], colors: [0xffaa66], blend: "add"
    })
    yield* Node.connect(kart.crashed, () => sparks.burst(60))
    yield* Node.ending(Effect.all([smoke.drain, sparks.drain], { concurrency: "unbounded" }))
  })
}) {}

class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const karts = yield* Node.group("Karts", Kart)
    yield* karts.spawn()
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Track))
    yield* Node.follow(Kart, KartView, { in: match })
  })
}) {}
```

- **`rate` is how many are born per tick.** Bind it to something of the game, and the smoke follows it. The other settings stay as they are for the life of the node.
- **`burst(amount, at)` emits many at once.** They come with the next step. `at` is seen from the node, and its `angle` turns the direction they go into.
- **The way the node looks turns `direction`.** Smoke from an exhaust goes backwards wherever the kart is heading. `gravity` pulls down the picture all the same.
- **Particles end with their node.** `drain` emits nothing more from `rate` and waits until the last one is gone, so give it to `Node.ending`. An explosion that is a node of its own can end with `Effect.andThen(sparks.drain, Node.free)` in a `Node.fork`.
- **`image` replaces the plain square**, and `colors` tint it. Use a picture that `Node.load` gives, which each renderer uploads or tints once. `blend: "add"` makes what is behind brighter, for sparks and flames.

They look the same with `Canvas.layer`, `Pixi.layer`, `Vgpu.layer` and `Gpu.layer`. A page takes them one step on each tick and draws them on their way between two ticks. When the page pauses, they stand still. While no camera shows any of them they [rest](/guides/out-of-view/), and come back as if they had not.

## Particles in space

`Draw3D.Particles` does the same with Three.js. Each particle is a square that faces the camera, with its `size` in units of the world. `direction` and `gravity` are vectors, `spread` is the angle of a cone, and `map` is a picture, such as `yield* Node.load(Three.texture("/smoke.png"))`. Fog covers them like everything else, and dims those with `blend: "add"`.

```ts
import { Node3D } from "arcadekit"
import { Draw3D } from "@arcadekit/three"

export class Torch extends Node.Service<Torch>()("Torch", {
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 2, z: 0 })
    yield* Draw3D.Particles.add("Flame", {
      capacity: 200, rate: 4, lifetime: [15, 35], speed: [0.01, 0.04], direction: { x: 0, y: 1, z: 0 }, spread: 0.7,
      size: [0.3, 0], colors: [0xffb23c, 0xff5533], blend: "add"
    })
  })
}) {}
```

With `@arcadekit/gpu`, `Gpu.particles` emits in the same way and [gives a list a row for each](/guides/gpu/#emit-sparks-and-smoke). The shader of the game draws them.

## Draw them by hand

`arcadekit/particles` has the emitters without a node, for a picture that needs more than turned squares.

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

Create such a pool in `make` of a node of the page, and advance it once per tick in `Node.process`. Pass a point for continuous emission or omit it to age existing particles. All rates, motion and lifetimes use these ticks. Angles use radians. Independent random state resets with `reset()`. Excess births increment `dropped`, and expired rows compact in place. Indices may change, and `sparks.id(index)` is a number that a particle keeps. These mutable pools are not state of the game. Rebuild from recorded events on seek if the effect must match a replay.

In `Canvas.paint`, `Pixi.paint` or `Vgpu.paint`, `sparks.write(out, index, h.alpha)` writes one particle where it is between the last tick and this one. Pass `sparks.count, sparks.write` as the final arguments to a vgpu batch, or create a Pixi writer with `sparks.sprite(textureWidth, textureHeight)`. `Particles3D.make` is the emitter in space, and `h.billboards(key, count, write)` of `Three.paint` draws it. `Trail.forEach` visits samples oldest first with strength from one down to zero. Run `pnpm run test:particles` for browser controls, `pnpm run test:renderers` for GPU integration and `pnpm run bench:particles` for CPU updates and batch writes.
