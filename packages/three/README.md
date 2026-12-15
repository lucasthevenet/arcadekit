# @arcadekit/three

Three.js views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with `arcadekit@1.0.0-alpha.0`, `effect@^4.2.1` and `three@^0.187.0`. For TypeScript, add `@types/three@^0.187.0`.

```ts
import { Three } from "@arcadekit/three"
import { BrowserHost } from "arcadekit/browser"

const screen = Three.scene(Rink).make({
  size: [320, 180],
  view: (h, f) => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.sphere("skater", { position: [f.lerp(m => m.x) - 160, 0, 0], scale: 16, color: 0x52dfc4 }))
})

const run = BrowserHost.run(screen, {}, canvas)
```

Use `Three.game(game)` for scene stacks. The browser host owns the clock, input and renderer lifetime. `Three.gltf` creates an asset reference for a self-contained GLB or embedded glTF. Caller-supplied geometries and materials stay caller-owned.

Transforms accept Euler angles in `rotation` or an XYZW unit quaternion in `quaternion`. For a pose from `arcadekit/physics3d`, pass `{ position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose)) }` using `Vec3` and `Quat` from `arcadekit/math`.
