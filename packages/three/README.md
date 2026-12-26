# @arcadekit/three

Three.js views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `three@^0.187.0`. For TypeScript, add `@types/three@^0.187.0`.

```ts
import { Three } from "@arcadekit/three"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const RinkView = Three.node(Rink, { size: [320, 180] }, h => [
  h.camera("eye", { projection: "orthographic", height: 180 }),
  h.sphere("skater", { position: [h.lerp(rink => rink.x) - 160, 0, 0], scale: 16, color: 0x52dfc4 })
])

const run = Effect.scoped(Browser.run(Browser.game(RinkGame, RinkView), element, { actions: [Pad] }))
```

Use `Rink`, `RinkGame` and `Pad` from [A first node](https://arcadekit.dev/guides/first-node/). For a 3D world with HTML controls, put `h.viewport(RinkView)` inside a `Browser.node(Rink, view)`.

A view receives `(h, node)`, where `node` is what `make` of the node returned. It can be an `Effect.fnUntraced` function to read state with `yield*`. Return one shape, an array in paint order, or `null` to draw nothing. A view without a `size` is drawn on the canvas of another one, with `h.nodes`:

```ts
const LampView = Three.node(Lamp, h => h.sphere("bulb", { scale: 0.2, color: 0xffe768 }))
const StreetView = Three.node(Street, { size: [320, 180] }, h => [
  h.camera("eye", { position: [0, 2, 8] }),
  ...h.nodes(LampView)
])
```

`h.nodes` draws every lamp below the street in tree order, each around its own origin and where its `Node3D` pose is. Give a view its models with `assets`, as in `{ size: [320, 180], assets: { car: Three.gltf("/car.glb") } }`, and draw `h.model("car", h.assets.car)`. Nothing is drawn before they are loaded. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` makes a page of one game. For menus and HTML controls, [put HTML around the canvas](https://arcadekit.dev/guides/first-node/#put-html-around-the-canvas). See [Draw a game of many nodes](https://arcadekit.dev/guides/renderers/#draw-a-game-of-many-nodes).

Put what needs a camera of its own into a layer. It lies over what comes before it in the list, with its own lights and depth:

```ts
const CabView = Three.node(Street, { size: [320, 180] }, h => [
  h.camera("eye", { position: [0, 2, 8] }),
  ...h.nodes(LampView),
  h.layer("hud",
    h.camera("flat", { projection: "orthographic", height: 180 }),
    h.plane("aim", { scale: 4, color: 0xffffff }))
])
```

A layer has to be at the top level of a view with a canvas. See [Put a HUD or a weapon over a 3D world](https://arcadekit.dev/guides/renderers/#put-a-hud-or-a-weapon-over-a-3d-world).

`Three.gltf` creates an asset reference for a self-contained GLB or embedded glTF. Caller-supplied geometries and materials stay caller-owned.

Transforms accept Euler angles in `rotation` or an XYZW unit quaternion in `quaternion`. For a pose from `arcadekit/physics/3d`, pass `{ position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose)) }` using `Vec3` and `Quat` from `arcadekit/math`.

## Lighting and post-processing

Enable `Three.configure({ shadows: true, graph })`, set `castShadow` on a directional or point light and the casting meshes, and `receiveShadow` on lit surfaces. Lights accept `shadowSize` and `shadowBias`. `h.fog("haze", { color, density })` puts fog in the picture. With `{ color, near, far }` it goes evenly from one distance to the other. Lit primitives support `roughness`, `metalness` and `emissive`. Provide an environment texture through the renderer settings. Model instances accept named `morphs` weights and `clips`, the animations of a glTF model with a time and a weight each. See [Animate a model](https://arcadekit.dev/guides/renderers/#animate-a-model). `Three.lod(distance, [[0, near], [12, far]])` selects detail at inclusive distances.

Build a graph outside the view. `RenderGraph.surface()` reads the composed image, including every layer. A shader returns a color image that other shaders can reuse.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.shader({
  uniforms: { picture: RenderGraph.surface(), tint: [1, 0.9, 0.8] },
  fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
})
const renderer = Three.configure({ graph })
```

For a depth-aware effect, create `const world = RenderGraph.panel()` and use `h.camera("eye", { panel: world })`. The effect then applies to what this camera draws, and an `h.layer` over it stays as it is. Bind `world.color` and `world.depth` in `uniforms`. A callback such as `inverseProjection: ({ camera }) => camera.projectionMatrixInverse` reads the camera that drew it. The renderer owns targets and materials through resize, recovery and disposal.

See the [render passes guide](https://arcadekit.dev/guides/lighting/) for composition and migration.
