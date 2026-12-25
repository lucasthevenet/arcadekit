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

Use `fixed` to lock relative pose, `revolute` for a hinge, `prismatic` for a slider, `rope` to limit separation or `spring` for a damped connection. In 3D there is also `spherical`, a ball joint. Supply a nonzero `axis` for sliders and 3D hinges. It is the same direction in the space of both bodies, so at rest they are turned alike. For a wheel, turn the cylinder as a part of a compound and leave the body as it is. Hinges and sliders accept `limits` and a `motor`, which either keeps a `speed` with a `factor` or is a [muscle](#muscles). Use metres and radians. Set `contacts: true` to enable collisions between connected bodies.

You can change the joints of a body while the game runs. Give it another list, for example `row.body = { ...row.body, joints: [] }` to take all of them away. Leave out `Body.dynamic` there, because it takes no finished body in 3D. The body stays and so do its contacts. A new motor goes to the joint that is there. Any other change makes that one joint again. A change to anything else in the config, such as the shape, rebuilds the body and every joint it is part of. Removing a parent disconnects the child. A recycled entity slot cannot reconnect an old joint. Solver checkpoints preserve the live constraints.

## Limits of a ball joint

A ball joint turns every way. With `limits` it becomes a shoulder, a hip or a neck.

| Option | Meaning |
| --- | --- |
| `axis` | The direction of the limb in its own space. Left out it is `Vec3.unitY`, the way a capsule lies. |
| `rotation` | How the limb is turned in the space of its parent at rest. Left out, both are turned alike. |
| `limits.swing` | How far the limb can tilt from rest, in radians. |
| `limits.twist` | The lowest and the highest turn about the limb itself, in radians. |

Set both limits. One you leave out is free, and a limb that is twisted far tilts less than `swing`. With a free twist and a small swing, a muscle trembles when it aims at more than a quarter turn of twist, and the limb never sleeps. For a joint that turns about one axis only, use `revolute`.

The swing counts for each of the two directions across the limb. Between them a limb reaches further, 42° for a swing of 30°, 78° for 60° and 109° for 90°.

A hard hit can push a limb past its limits for a moment. More `substeps` keep it closer. With only one, a limb can stay stuck outside.

## Muscles

A motor with a `target` is a muscle. It pulls a joint towards a pose and never harder than its `strength`, so a limb can reach, hold or brace itself and still give way when something heavy hits it. Muscles hold a pose and keep no balance. A figure that nothing carries still falls over.

| Option | Hinge or ball joint | Slider | Left out |
| --- | --- | --- | --- |
| `target` | An angle, or a `Quat` from rest for a ball joint | A position along the axis | Required |
| `strength` | Largest torque in N m | Largest force in N | Required |
| `stiffness` | N m for each radian off the target | N per metre | 5 × `strength` |
| `damping` | N m for each radian per second | N for each metre per second | `stiffness` / 20 |

This arm has a shoulder and an elbow.

```ts
import type { Entity } from "arcadekit/ecs"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Body, Joint, Shape } from "arcadekit/physics/3d"

const torso = Body.dynamic({ shape: Shape.capsule(0.3, 0.14), density: 1000 })

const upperArm = (torso: Entity.Ref) => Body.dynamic({
  shape: Shape.capsule(0.3, 0.045), density: 1000,
  joints: [Joint.spherical({
    parent: torso,
    parentAnchor: Vec3.make(0.22, 0.2, 0),
    anchor: Vec3.make(0, 0.2, 0),
    limits: { swing: Scalar.radians(85), twist: [-0.8, 0.8] },
    motor: { target: Quat.fromAxisAngle(Vec3.unitX, -1), strength: 85 }
  })]
})

const forearm = (upperArm: Entity.Ref) => Body.dynamic({
  shape: Shape.capsule(0.3, 0.04), density: 1000,
  joints: [Joint.revolute({
    parent: upperArm,
    parentAnchor: Vec3.make(0, -0.2, 0),
    anchor: Vec3.make(0, 0.2, 0),
    axis: Vec3.unitX, limits: [-2.4, 0],
    motor: { target: -0.5, strength: 55 }
  })]
})
```

The arm hangs down at rest. A turn of -1 about X lifts it towards +Z. In `init`, spawn the parent first and pass its entity on. Place the bodies so that the two anchors of each joint meet.

```ts
const body = world.spawn(Body.prefab, Body.at(torso, { x: 0, y: 1.2, z: 0 }))
const upper = world.spawn(Body.prefab, Body.at(upperArm(body), { x: 0.22, y: 1.2, z: 0 }))
world.spawn(Body.prefab, Body.at(forearm(upper), { x: 0.22, y: 0.8, z: 0 }))
```

- **Give the bodies real masses.** Strength is in newton metres, and people weigh about 1000 kg per cubic metre. With the default `density` of 1 this arm weighs 4 grams.
- **Leave strength to spare.** Holding a limb out level takes its mass times 9.81 times the distance of its centre from the joint. This arm needs about 15 N m at the shoulder. It then hangs about 3° below its target, or 2° with four `substeps`. Set a higher `stiffness` for a firmer pose.
- **Start from these strengths.** For a person of 75 kg use about 45 for the neck, 150 for the spine, 85 for a shoulder, 55 for an elbow, 12 for a wrist, 280 for a hip, 180 for a knee and 60 for an ankle.

The target of a ball joint turns about the axes of the limb, starting from its pose at rest. A target past the limits stops at them. A hinge takes the short way round to its target. If its limits leave it more than half a turn, that way can end at a limit.

### Move a muscle

`Body.drive` returns the body with another motor on one of its joints. Call it in a system before the physics phase. The last argument is the place of the joint in `joints` and defaults to 0.

```ts
import { Component, Phase, Prefab, Query, System } from "arcadekit/ecs"

const Waving = Component.tag("Waving")
// Spawn the upper arm with this one instead of Body.prefab.
const WavingLimb = Prefab.make("WavingLimb", { ...Body.parts, waving: Waving })
const arms = Query.make({ write: { body: Body.Config }, with: [Waving] })

const Wave = System.define("Wave", { phase: Phase.motion, query: arms }).make(({ rows, tick }) => {
  const target = Quat.fromAxisAngle(Vec3.unitX, -1 + 0.4 * Scalar.sin(tick / 10))
  rows.forEach(row => {
    row.body = Body.drive(row.body, { target, strength: 85 })
  })
})
```

A new target wakes both bodies. One that is the same as before does not, so a figure that holds its pose can sleep.

The hinges and sliders of `arcadekit/physics/2d` take the same muscles, and its `Body.drive` works the same way.

## A body that falls limp

To knock a figure out, set the `strength` of its muscles to 0, for a ball joint with `Body.drive(body, { target: Quat.identity, strength: 0 })`. The joints and their limits stay.

- **Use `substeps: 4` in `Physics3D.define`**, and at least 2. After a fall of 3 metres the joints of a figure came apart by up to 10 cm with one substep and by less than 2 cm with four.
- **Give every limb `angularDamping: 0.5`.** Without it a limp limb can keep swinging, and that keeps the whole figure awake.
- **Expect 1 to 2 ms a tick** for a figure of 15 capsules with four substeps. In a run in Node it took 1.7 ms while every muscle moved and 1.1 ms while they held still. Online, a late input can make a player run up to 12 ticks in one frame.
- **Count about 65 KiB for each figure** of 13 bodies in the first packet of a player who joins later. Two of them on 64 by 64 cells fit into the 256 KiB of a WebRTC link and three do not. See [Play on it online](/guides/physics3d/#play-on-it-online).

### Carry a figure

A figure needs something that carries it to stand, to walk and to get up again. Take a kinematic body that touches nothing and join the pelvis to it with a strong muscle.

```ts
import { Groups } from "arcadekit/physics/3d"

const carrier = Body.kinematic({ shape: Shape.sphere(0.05), groups: Groups.make(0, 0) })
const carry = (pelvis: Body.Definition, carrier: Entity.Ref, target = Quat.identity): Body.Definition =>
  ({ ...pelvis, joints: [Joint.spherical({ parent: carrier, motor: { target, strength: 900 } })] })
const drop = (pelvis: Body.Definition): Body.Definition => ({ ...pelvis, joints: [] })
```

- **To stand and walk**, spawn the carrier in the middle of the pelvis and join them with `carry`. Move the carrier with its velocity, and the figure goes along.
- **To fall**, use `drop` on the pelvis and set the `strength` of all other muscles to 0.
- **To get up**, set the carrier to the position of the pelvis with `Body.pose`, without the rotation. Join them with `carry(body, carrier, lying)`, where `lying` is the `Body.rotation` of the pelvis, and give the other muscles their strength back. Then raise the carrier with its velocity for a second or two, and use `Body.drive` on the pelvis to turn its target from `lying` to `Quat.identity` with `Quat.slerp`.

## Move a character

Call `frame.moveCharacter(entity, displacement, options)` on the last physics frame from a motion system. It returns an Effect `Option` with the safe movement, grounded flag and collisions. Missing or stale references return `None`. Use a kinematic body and divide the movement by `dt` to write its next velocity. The query ignores sensors and never applies impulses. Options include `offset`, `up`, `step`, `snap`, `slide`, slope limits, groups and a body to exclude. Set `snap` on slopes and [hills](/guides/physics3d/#ground-with-hills), so that the character stays on the ground on its way down.

Run `pnpm run test:constraints` to resume a mid-swing Node checkpoint in Chromium. `pnpm run bench:constraints` runs the hiker for 600 ticks and verifies the restored solver.
