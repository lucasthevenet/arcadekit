---
title: "Math and spatial queries"
topics: [math, spatial]
---

```ts
import { Option, pipe } from "effect"
import { Bounds2, Mat3, Mat4, Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"

const heading = pipe(Vec2.unitX, Vec2.rotate(Scalar.radians(90)), Vec2.scale(20))
const rotation = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
const matrix = Mat4.compose(Vec3.make(1, 2, 3), rotation, Vec3.one)
const point = Mat4.transformPoint(matrix, Vec3.unitX)
const inverse = Mat4.inverse(matrix)
if (Option.isSome(inverse)) console.log(Mat4.transformPoint(inverse.value, point))
```

Vectors are frozen records with `x`, `y` and optional third dimension `z`. Use `Vec3.toTuple` for Three.js position props. The math types expose Effect schemas, for example `Vec2.schema`, which you can use directly in a scene model. Normalizing a zero vector returns zero. A rotation needs a nonzero axis or quaternion.

Angles are radians. `Scalar.sin`, `Scalar.cos` and `Scalar.atan2` use the same arithmetic as the rotation helpers to avoid differences in the last bit of native trigonometric results during replay. A positive 2D rotation maps +X toward +Y, clockwise on a Y-down canvas. 3D rotations are right-handed. `Quat.fromEuler` uses intrinsic XYZ order and `Quat.slerp` follows the shortest arc.

Matrix values are immutable column-major tuples. `Mat3` acts on 2D points and `Mat4` on 3D points. Compose applies scale, rotation and translation in that order. In `multiply(parent, child)`, the child acts first. Use `transformDirection` to ignore translation and `inverse` to handle singular matrices as `Option.none()`.

## Parent transforms

```ts
import { Prefab, World } from "arcadekit/ecs"
import { Spatial2D, Transform2D } from "arcadekit/spatial"

const { Local, Parent, local } = Transform2D
const Part = Prefab.make("Part", { local: Local })
const plan = World.define({ components: [Local], relations: [Parent] })
const view = plan.initial(world => {
  const ship = world.spawn(Part, { local: local({ x: 10, angle: Math.PI / 2 }) })
  const light = world.spawn(Part, { local: local({ x: 2 }) })
  world.relate(light, Parent, ship)
})
const tree = Transform2D.hierarchy(view)
const light = tree.entries[1]!.entity
console.log(Mat3.position(tree.world(light))) // { x: 10, y: 2 }
const detached = plan.commands(view, world => {
  Transform2D.reparent(world, light, undefined, { keepWorld: true })
})
```

Use `Transform2D.world(view, entity)` for a single chain. `hierarchy(view)` resolves each local once and keeps the result independent of later writes. In a system declare `query: Transform2D.query` and `relations: [Transform2D.Parent]`, then call `Transform2D.hierarchy($)`. Every ancestor needs a local component. A stale entity or a missing transform fails the lookup. Use `Transform3D` with `rotation: Quat.identity` for the 3D version.

Packed locals store translation and the columns of the linear transform. Assign `local.x` directly in a writing query. `fromMatrix` accepts affine matrices, including shear and reflections. Removing a parent detaches its children. Reparenting an existing entity preserves the local value by default. With `keepWorld: true`, the new local is computed from the current world matrices and requires an invertible destination. The parent link and local change together at the phase boundary. For other component writes that must take effect alongside structural edits, use `world.set(entity, component, value, { defer: true })`.

## Build an index

```ts
const entries = tree.bounds(Bounds2.fromCenter(Vec2.zero, Vec2.make(2, 2)))
const index = Spatial2D.grid(entries, { cellSize: 8 })
const nearby = index.within(Vec2.make(9, 2), 5)
const closest = index.nearest(Vec2.zero, { maxDistance: 32, exclude: light })
const contact = index.raycast(Vec2.zero, Vec2.unitX, 20)
```

Use `tree.bounds(entity => localBox)` for per-entity boxes and return `undefined` to skip a node. Or supply `{ entity, bounds }` records directly, one per slot. `Bounds2.fromCenter` and `Bounds3.fromCenter` take full dimensions. A point is a zero-size box. The index copies bounds and portable references. Rebuild after a world change or restore and resolve hits with `world.resolve(hit.entity)`. No derived index is stored in checkpoints.

Both `Spatial2D` and `Spatial3D` offer `grid(entries, { cellSize })` and `bvh(entries)`. A uniform grid is useful for short-range queries over similarly sized objects. Oversized queries and unbounded nearest searches fall back to a scan. A BVH splits boxes by center and prunes distant branches during searches.

- `overlap(box)` includes touching edges and returns references in entity order.
- `within(point, radius)` measures distance to the nearest point on each box. Hits include the reference, point and distance, sorted by distance and then entity index.
- `nearest(point, options)` and `raycast(origin, direction, maxDistance)` return an optional hit. Ray directions are normalized. A ray starting inside returns distance zero. All queries accept an optional `exclude` reference.

These queries test world-space axis-aligned boxes. Use Rapier for shape-accurate physics contacts. Run `pnpm run test:spatial` for a cross-runtime replay and interactive Chromium checks.

`pnpm run bench:spatial` compares a scan, a grid and a BVH over the same 10,000 2D boxes. It reports median build time separately from 500 overlap queries and checks every result against a direct scan. Include the rebuild cost when choosing an index for moving objects.
