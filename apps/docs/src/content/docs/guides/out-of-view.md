---
title: "Out of view and far away"
topics: [browser, spatial]
---

A large level has much that no player sees. Arcadekit leaves work out for it in three ways:

| | What it leaves out | What you write |
| --- | --- | --- |
| **By itself** | Drawing shapes with a size it knows, sprite animations, and particles | Nothing |
| **`Draw2D.reach(12)`** | The same for text, what you paint by hand, and sizes that change | How far the node draws |
| **`Spatial2D.awakeNear(Hero, 400)`** | Turns of a whole node of the game, such as an enemy that thinks | How near somebody has to be |

The first two change only the work of the page. What comes back into view is where it would be if it had never rested. The third is a rule of your game.

## Know what rests by itself

A shape is not drawn while no camera shows it, if its place and size are plain numbers. Its colour, picture, pose and opacity can still be bound.

```ts
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"
import { Draw2D } from "arcadekit/browser"

class Cart extends Node.Service<Cart>()("Cart", {
  make: Effect.gen(function*() {
    yield* Node2D.place({ x: 900, y: 0 })
    const health = yield* Node.state(16)
    return { health: health.get }
  })
}) {}

class CartView extends Node.Service<CartView>()("CartView", {
  make: Effect.fn(function*(cart: Node.Observed<typeof Cart>) {
    // Rests out of view, because its size is known.
    yield* Draw2D.Rect.add("Body", { x: -8, y: -4, width: 16, height: 8, fill: "tomato" })
    // Rests too, and the smoke lies along the way when you catch up with the cart.
    yield* Draw2D.Particles.add("Smoke", { capacity: 100, rate: 0.5, lifetime: [20, 40], speed: [0.2, 1], size: [4, 12] })
    // Asked for in each frame, because its width can change at any moment.
    yield* Draw2D.Rect.add("Health", { x: -8, y: -9, width: cart.health, height: 2, fill: "lime" })
  })
}) {}
```

| Rests by itself | Does not |
| --- | --- |
| `Circle`, `Rect`, `Image`, `Sprite` and `AnimatedSprite` with a size in plain numbers | `Text`, and everything in a `paint` |
| `Draw3D.Box`, `Sphere` and `Plane` | `Draw3D.Mesh`, `Instances`, `Model`, and what has `castShadow` |
| [`Animation.add`](/guides/animation/), when no picture asks for its pose | An animation of which somebody hears the markers or `ended`, or with a `speed` that is an Effect |
| [Particles](/guides/particles/) | A picture with a [shader](/guides/sprites/#write-a-shader-for-a-sprite) that is bound or has a `reach` |

Lights and fog are always drawn, because they reach the picture from anywhere.

## Say how far a node draws

Nobody knows how wide a text will be before it is drawn. So say how far everything in the node reaches from its place, at most:

```ts
class NamedCartView extends Node.Service<NamedCartView>()("NamedCartView", {
  make: Effect.fn(function*(cart: Node.Observed<typeof Cart>) {
    yield* Draw2D.reach(40)
    yield* Draw2D.Rect.add("Health", { x: -8, y: -9, width: cart.health, height: 2, fill: "lime" })
    yield* Draw2D.Text.add("Name", { x: 0, y: -14, value: "Coal cart", font: "8px sans-serif", fill: "white" })
  })
}) {}
```

Think of a circle around the node. While no camera sees any of that circle, nothing in it is drawn. `Draw3D.reach` is a ball in the same way.

- **Say too much rather than too little.** What reaches further than you said appears in one piece at the edge of the picture.
- **It holds for all nodes below.** Give a part a reach of its own with `Node.box("Flag", Draw2D.reach(20), flag)`.
- **Particles need no room in it.** They stay until they have left the picture themselves.
- **A `scale` around the node makes it larger too.** A shadow in 3D belongs to what the node draws.

`Node.process` and `Node.frame` go on, as do timers, tweens, sounds and cameras, because Arcadekit cannot know what yours do. `reach` gives whether the node was in the last picture. Ask it in work that only moves what is seen:

```ts
class GrassView extends Node.Service<GrassView>()("GrassView", {
  make: Effect.gen(function*() {
    const inView = yield* Draw2D.reach(20), lean = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      if (yield* inView) yield* lean.set(Math.sin((yield* Node.tick) / 20) * 3)
    }))
    yield* Draw2D.Rect.add("Blade", { x: lean.get, y: 0, width: 2, height: 12, fill: "green" })
  })
}) {}
```

## Let far enemies think less often

The page can leave out pictures, but the enemies of the game still move. `awakeNear` says how often a node has a turn, by how near the nearest [member](/guides/math/#find-the-nearest-node) of a class is:

```ts
import { Spatial2D } from "arcadekit/spatial"

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    yield* Node2D.place({ x: 0, y: 0 })
    yield* Spatial2D.member()
  })
}) {}

class Slime extends Node.Service<Slime>()("Slime", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 900, y: 0 })
    // Up to 200 a turn in each tick, up to 400 in each fourth, and further away none.
    yield* Spatial2D.awakeNear(Hero, [{ within: 200 }, { within: 400, every: 4 }])
    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta
      yield* place.update(at => ({ ...at, x: at.x - 20 * dt }))
    }))
  })
}) {}
```

`Spatial2D.awakeNear(Hero, 400)` is short for one tier with a turn in each tick. `Spatial3D.awakeNear` does the same in space.

| | Between two turns | Further away than the last tier |
| --- | --- | --- |
| Time | Is made up. `Node.delta` is that of all the ticks since the last turn | Stands still, as with a [`Node.timeScale`](/guides/time-scale/) of 0 |
| Processes, timers, animations, abilities and behavior trees | Go on at the next turn | Wait |
| Tweens, timelines, cooldowns and `timer.left`, when you ask them | Say where they are now | Stay as they are |
| Bodies | Move in each tick | Stand still, and are in the way |
| Signals, presses and messages | Are heard at once. `Node.delta` is 0 there | The same |
| The picture | Glides from turn to turn | Stands still |

- **Choose a distance larger than what a player can see.** A camera has no say here, because each player has another one and the game has to be the same on every machine. A distance that is too small shows as enemies that stand still in the picture.
- **Multiply by `Node.delta`.** Code such as `x + 2` in each turn gets slower with fewer turns.
- **Something fast takes one long step at a turn.** At 300 a second, a fourth tick is a step of 20, which can jump over a thin wall. A body does not, and [`slide`](/guides/physics2d/) looks at the whole way.
- **A timer can end late, but never early.** With a turn in each fourth tick that is up to 3 ticks.
- **With several players the nearest one counts.** Nodes take turns, so a crowd never thinks in one tick.
- **It is a question for each node.** It pays off where many are far away. For a whole room, say it once in the node of the room.

Run `pnpm run bench:offscreen` for the cost of units out of view and of enemies with fewer turns.
