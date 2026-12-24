# @arcadekit/three

Three.js views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `three@^0.187.0`. For TypeScript, add `@types/three@^0.187.0`.

```ts
import { Three } from "@arcadekit/three"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const RinkView = Three.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.sphere("skater", { position: [h.lerp(m => m.x) - 160, 0, 0], scale: 16, color: 0x52dfc4 }))
})

const run = Effect.scoped(Browser.run(Browser.game(RinkView), element, { actions: [Pad] }))
```

See [Ion Rush](https://github.com/lucasthevenet/arcadekit/tree/main/examples/ion-rush) for a complete racer built with this adapter.

For a 3D world with HTML controls, put `h.viewport(RinkView)` inside a `Browser.scene(RinkLogic)` view. See [Domino Run](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/dominoes/dominoes-view.ts) for a timer over a Three.js board.

A view receives `(h, model)`. Return drawing nodes and child placements together in paint order, and `null` to skip a node. To draw a tree on one surface, draw each child the logic selected with `h.children.track(Track)`, where `Track` is `Three.scene(TrackLogic).make({ view })`. Children inherit the root's `size` and paint in placement order. `Browser.game` opens one simulation and plays it. A game with menus has a `Scene.local` root of its own. See [Compose scenes](https://arcadekit.dev/guides/composition/). `Three.gltf` creates an asset reference for a self-contained GLB or embedded glTF. Caller-supplied geometries and materials stay caller-owned.

Transforms accept Euler angles in `rotation` or an XYZW unit quaternion in `quaternion`. For a pose from `arcadekit/physics/3d`, pass `{ position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose)) }` using `Vec3` and `Quat` from `arcadekit/math`.

## Lighting and post-processing

Enable `Three.configure({ shadows: true, graph })`, set `castShadow` on a directional or point light and the casting meshes, and `receiveShadow` on lit surfaces. Lights accept `shadowSize` and `shadowBias`. Lit primitives support `roughness`, `metalness` and `emissive`. Provide an environment texture through the renderer settings. Model instances accept named `morphs` weights. `Three.lod(distance, [[0, near], [12, far]])` selects detail at inclusive distances.

Build a graph outside the view. `RenderGraph.surface()` reads the composed image, including overlays. A shader returns a color image that other shaders can reuse.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.shader({
  uniforms: { picture: RenderGraph.surface(), tint: [1, 0.9, 0.8] },
  fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
})
const renderer = Three.configure({ graph })
```

For a depth-aware effect, create `const world = RenderGraph.panel()` and use `h.camera("eye", { panel: world })`. Bind `world.color` and `world.depth` in `uniforms`. A callback such as `inverseProjection: ({ camera }) => camera.projectionMatrixInverse` reads the camera that drew that panel. Each matching placement runs its own graph before the next panel draws. The renderer owns targets and materials through resize, recovery and disposal.

See [Lantern Hill](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/lighting/lighting-three.ts) for an outline followed by a quarter-resolution glow and the [render passes guide](https://arcadekit.dev/guides/lighting/) for composition and migration.
