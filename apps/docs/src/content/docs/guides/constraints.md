---
title: "Joints and character movement"
topics: [physics/2d, physics/3d]
---

Both `arcadekit/physics/2d` and `arcadekit/physics/3d` export `Joint` alongside `Body` and `Shape`. Declare joints on the child body. The parent is an ECS reference, including its generation. Anchors use each body's local space and default to the origin.

```ts
import { Body, Joint, Shape } from "arcadekit/physics/2d"
import type { Entity } from "arcadekit/ecs"

const pendulum = (parent: Entity.Ref) => Body.dynamic({
  shape: Shape.circle(0.3),
  joints: [Joint.revolute({ parent, anchor: { x: 0, y: 2 }, limits: [-1.2, 1.2] })]
})
```

Use `fixed` to lock relative pose, `revolute` for a hinge, `prismatic` for a slider, `rope` to limit separation or `spring` for a damped connection. The 3D adapter also supports `spherical`. Supply a nonzero `axis` for sliders and 3D hinges. Hinges and sliders accept `limits` and a velocity `motor` with `speed` and `factor`. Use metres and radians. Set `contacts: true` to enable collisions between connected bodies.

The solver retains joints while both bodies stay unchanged. Replacing a body's config rebuilds its incident joints. Removing a parent disconnects the child. A recycled entity slot cannot reconnect an old joint. Solver checkpoints preserve the live constraints.

Call `frame.moveCharacter(entity, displacement, options)` on the last physics frame from a motion system. It returns an Effect `Option` with the safe movement, grounded flag and collisions. Missing or stale references return `None`. Use a kinematic body and divide the movement by `dt` to write its next velocity. The query ignores sensors and never applies impulses. Options include `offset`, `up`, `step`, `snap`, `slide`, slope limits, groups and a body to exclude.

Run `pnpm run test:constraints` to resume a mid-swing Node checkpoint in Chromium. `pnpm run bench:constraints` runs the hiker for 600 ticks and verifies the restored solver.
