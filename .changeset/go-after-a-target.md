---
"arcadekit": minor
---

`damp`, `smoothDamp` and `spring` of `Scalar`, `Vec2`, `Vec3` and `Quat` go after a target that can move at any time, and give the same result at any tick rate. `Scalar.dampAngle`, `Scalar.smoothDampAngle` and `Scalar.springAngle` do so for an angle. `Scalar.exp` is `Math.exp` with the same bits in every browser. [Go after a target](https://arcadekit.dev/guides/math/#go-after-a-target) shows how.

The cameras use them for `smoothing`. A `Draw3D.Camera` on a node that keeps turning is now as far behind in its turn as in its place, whatever the tick rate is.
