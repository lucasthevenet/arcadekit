---
"arcadekit": minor
"@arcadekit/rapier": minor
---

3D worlds can have hilly ground, ball joints have limits, and joints have muscles that pull towards a pose.

**Ground.** `Shape.heightfield` makes ground from a grid of heights, for `Body.fixed`. Bodies, rays, sweeps, overlaps, characters, saves and players who join late work on it. Compute the heights with `arcadekit/math`, so that every player gets the same ones.

```ts
const hills = Shape.heightfield({
  width: 64, depth: 64, columns: 64, rows: 64,
  height: (x, z) => 2 * Scalar.sin(x / 6)
})
const ground = Body.fixed({ shape: hills })
```

`body.shape` can now be a height field. Code that passes the shape of a body on to `castShape`, `overlap` or `Shape.compound` has to check `kind` first. A whole 3D body no longer goes through `Body.dynamic`, `Body.kinematic` or `Body.fixed`. Write `{ ...body, joints }` instead of `Body.dynamic({ ...body, joints })`.

**Limits and muscles.** `Joint.spherical` takes `limits: { swing, twist }`, an `axis` along the limb and a `rotation` at rest. Its `motor`, and that of a hinge or a slider in 2D and 3D, can be a muscle with a `target` and a largest `strength`. `Body.drive` gives a joint another motor, so a game can move the target on every tick.

```ts
row.body = Body.drive(row.body, { target: Quat.fromAxisAngle(Vec3.unitX, -1), strength: 85 })
```

**Joints no longer rebuild bodies.** A body whose `joints` change stays where it is and keeps its contacts. Until now it was made again, and everything it touched sent another `begin`.

**Compound shapes.** A player who joins late no longer desyncs in a 3D world with compound shapes. Such a world now loads its own save on every tick, which takes about 0.2 ms with 10 bodies and 1 ms with 300. `manifolds` now also has the points where several parts of a compound touch.

The version of both solvers has changed. Checkpoints and recordings of a scene with physics from earlier versions do not load. Those of other scenes do.
