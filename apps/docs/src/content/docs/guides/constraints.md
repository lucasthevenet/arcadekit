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
  Move: Input.axis([Input.keys("KeyA", "KeyD")]),
  Jump: Input.button([Input.key("Space")])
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

`Input` gives the controls of the player [whose branch](/guides/nodes/#give-each-player-a-branch) the hero is in. A kinematic body feels no gravity, so the hero keeps its own speed of falling in `rise`. Options of `slide` include `offset`, `up`, `step`, `snap`, `slide`, slope limits, `groups` and a node to `exclude`.

In an ECS world, a motion system calls `frame.moveCharacter(entity, displacement, options)` on the last physics frame. It returns an Effect `Option` with the safe movement, grounded flag and collisions. Missing or stale references return `None`. Divide the movement by `dt` to write the next velocity of the body.

Run `pnpm run test:constraints` to resume a mid-swing Node checkpoint in Chromium. `pnpm run bench:constraints` runs the hiker for 600 ticks and verifies the restored solver.
