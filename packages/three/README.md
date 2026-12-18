# @arcadekit/three

Three.js views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `three@^0.187.0`. For TypeScript, add `@types/three@^0.187.0`.

```ts
import { Three } from "@arcadekit/three"
import { BrowserHost } from "arcadekit/browser"

const screen = Three.scene(Rink).make({
  size: [320, 180],
  view: h => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.sphere("skater", { position: [h.lerp(m => m.x) - 160, 0, 0], scale: 16, color: 0x52dfc4 }))
})

const run = BrowserHost.run(screen, {}, canvas)
```

For a 3D world with HTML controls, put `h.viewport(screen)` inside a `Browser.scene(Rink)` view. Pass the browser scene and a container to `BrowserHost.run`. See [Domino Run](https://github.com/lucasthevenet/arcadekit/blob/main/examples/dominoes/dominoes-view.ts) for a timer over a Three.js board.

Parent and leaf views receive `(h, model)`. Return drawing nodes and child placements together in paint order. Use `null` to skip a node. For a shared surface, use `Three.scene(root).make({ size, view: h => [h.children.track(Track), h.children.pause(Menu)] })`. Build each child with `Three.scene(child).make({ view })`. Children inherit the root size and paint in placement order. The browser host owns the clock, input and renderer lifetime. `Three.gltf` creates an asset reference for a self-contained GLB or embedded glTF. Caller-supplied geometries and materials stay caller-owned.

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

See [Lantern Hill](https://github.com/lucasthevenet/arcadekit/blob/main/examples/lighting/lighting-three.ts) for an outline followed by a quarter-resolution glow and the [render passes guide](https://arcadekit.dev/guides/lighting/) for composition and migration.
