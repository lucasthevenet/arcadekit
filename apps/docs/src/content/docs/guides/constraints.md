---
title: "Joints and character movement"
topics: [physics/2d, physics/3d]
---

## Connect two bodies

Both `arcadekit/physics/2d` and `arcadekit/physics/3d` export `Joint` alongside `Body` and `Shape`. Declare joints on one of the two bodies and name the other one as `parent`. A node knows the other one by its `Node.self`, and `Body2D.entity` or `Body3D.entity` turns that into what a joint takes. Anchors use each body's local space and default to the origin.

```ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Body, Body2D, Joint, Shape } from "arcadekit/physics/2d"

class Hook extends Node.Service<Hook>()("Hook", {
  make: Effect.gen(function*() {
    yield* Body2D.make(Body.fixed({ shape: Shape.circle(0.1) }), { x: 0, y: 4 })
    return { me: yield* Node.self }
  })
}) {}

class Bob extends Node.Service<Bob>()("Bob", {
  make: Effect.fn(function*({ hook }: { readonly hook: Node.Ref }) {
    const body = yield* Body2D.make(Body.dynamic({
      shape: Shape.circle(0.3),
      joints: [Joint.revolute({
        parent: Body2D.entity(hook), anchor: { x: 0, y: 2 }, limits: [-1.2, 1.2]
      })]
    }), { x: 0, y: 2, vx: 3 })
    return { pose: body.pose.get }
  })
}) {}

class Pendulum extends Node.Service<Pendulum>()("Pendulum", {
  make: Effect.gen(function*() {
    const hook = yield* Hook.add("Hook")
    return yield* Bob.add("Bob", { hook: hook.me })
  })
}) {}
```

Use `fixed` to lock relative pose, `revolute` for a hinge, `prismatic` for a slider, `rope` to limit separation or `spring` for a damped connection. In 3D there is also `spherical`. Supply a nonzero `axis` for sliders and 3D hinges. Hinges and sliders accept `limits` and a velocity `motor` with `speed` and `factor`. Use metres and radians. Set `contacts: true` to enable collisions between connected bodies.

The solver retains joints while both bodies stay unchanged. Setting the `definition` of a body rebuilds its joints. Freeing the parent disconnects the other body. Solver checkpoints preserve the live constraints.

In an [ECS world](/guides/ecs/), `parent` is the reference of an entity, including its generation. A recycled entity slot cannot reconnect an old joint.

## Move a character

A hero that walks and jumps is a kinematic body. Call `body.slide(velocity)` once per tick. It moves the body at up to this velocity and slides along what is in the way. It returns the velocity that is left, whether the body stands on the ground, and what it ran into. It ignores sensors and never pushes another body.

```ts
import { Input } from "arcadekit"

const Walk = Input.actions("Walk", {
  Move: Input.axis(),
  Jump: Input.button()
})
const outline = Body.kinematic({ shape: Shape.capsule(0.8, 0.3) })

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const body = yield* Body2D.make(outline, { x: 0, y: 1 })
    const rise = yield* Node.state(0)
    const standing = yield* Node.state(false)
    yield* Node.connect(Input.pressed(Walk.Jump), Effect.fn(function*() {
      if (yield* standing.get) yield* rise.set(8)
    }))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Walk)
      const y = (yield* rise.get) - 20 * (yield* Node.delta)
      const { velocity, grounded } = yield* body.slide({ x: Move * 4, y }, { snap: 0.1 })
      yield* standing.set(grounded)
      yield* rise.set(velocity.y)
    }))
    return { pose: body.pose.get, standing: standing.get }
  })
}) {}
```

`Input` gives the controls of the player [whose branch](/guides/nodes/#give-each-player-a-branch) the hero is in. A kinematic body feels no gravity, so the hero keeps its own speed of falling in `rise`. Options of `slide` include `offset`, `up`, `step`, `snap`, `slide`, slope limits, `groups`, and a node or a list of nodes to `exclude`.

`maxSlope` is the steepest slope that the hero climbs. `grounded` is true on a steeper one too. To keep the hero from jumping there, compare the [slope](/guides/math/#bounce-slide-and-slopes) of the `normal` of each collision with a limit of your own.

### Speed up, slide on ice and fall

This hero speeds up and brakes with [`Scalar.accelerate`](/guides/math/#speed-up-and-slow-down). Each floor has a grip of its own, and in the air it steers with other times.

```ts
import { Option } from "effect"
import { Scalar } from "arcadekit/math"

const run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1, turn: 0.08 }
const fall: Scalar.Handling = { ...run, accelerate: 0.4, brake: 2 }

class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.fn(function*({ x, width, grip }: { readonly x: number; readonly width: number; readonly grip: number }) {
    yield* Body2D.make(Body.fixed({ shape: Shape.box(width, 1) }), { x, y: -0.5 })
    return { grip }
  })
}) {}

class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.gen(function*() {
    const body = yield* Body2D.make(outline, { x: 0, y: 1 })
    const speed = yield* Node.state(0), rise = yield* Node.state(0)
    // The grip of the floor, or null in the air.
    const grip = yield* Node.state<number | null>(null)
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Walk), dt = yield* Node.delta, on = yield* grip.get
      const x = Scalar.accelerate(yield* speed.get, Move, on === null ? fall : run, dt, on ?? 1)
      const { velocity, grounded, collisions } = yield* body.slide({ x, y: (yield* rise.get) - 20 * dt }, { snap: 0.1 })
      yield* speed.set(velocity.x)
      yield* rise.set(velocity.y)

      // On some ticks no collision names the floor. Then the last grip still counts.
      const under = collisions.find(hit => hit.normal.y > 0.7)
      const floor = under && Option.getOrUndefined(yield* Node.part(under.node, Floor))
      yield* grip.set(grounded ? floor?.grip ?? on ?? 1 : null)
    }))
    return { pose: body.pose.get }
  })
}) {}
```

The `friction` of a body is for what the solver moves. A hero that moves with `slide` does not feel it, so its floors need a grip.

In an ECS world, a motion system calls `frame.moveCharacter(entity, displacement, options)` on the last physics frame. It returns an Effect `Option` with the safe movement, grounded flag and collisions. Missing or stale references return `None`. Divide the movement by `dt` to write the next velocity of the body.

Run `pnpm run test:constraints` to resume a mid-swing Node checkpoint in Chromium. `pnpm run bench:constraints` runs the hiker for 600 ticks and verifies the restored solver.
