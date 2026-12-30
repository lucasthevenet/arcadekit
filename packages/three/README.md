# @arcadekit/three

Three.js for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `three@^0.187.0`. For TypeScript, add `@types/three@^0.187.0`.

`Three.layer` draws the nodes of `Draw3D`:

```ts
import { Input, Node } from "arcadekit"
import { Draw3D, Three } from "@arcadekit/three"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

class RinkView extends Node.Service<RinkView>()("RinkView", {
  make: Effect.fn(function*({ x }: Node.Observed<typeof Rink>) {
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 180 })
    yield* Draw3D.Sphere.add("Skater", {
      position: Effect.map(Node.between(x), x => [x - 160, 0, -20]), scale: 16, color: 0x52dfc4
    })
  })
}) {}

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })
const page = Browser.game(RinkGame, RinkView, { size: [320, 180] })
const run = Browser.run(page, element).pipe(Effect.provide([Three.layer, Input.layer(PadKeys)]), Effect.scoped)
```

Use `Rink`, `RinkGame` and `Pad` from [A first node](https://arcadekit.dev/guides/first-node/).

`RinkView` is a node of the page that follows the rink. It is given what `make` of the rink returned, and it goes when the rink does. Draw a game of many nodes with one follower for each class:

```ts
import { Node3D } from "arcadekit"

class LampView extends Node.Service<LampView>()("LampView", {
  make: (_: Node.Observed<typeof Lamp>) => Draw3D.Sphere.add("Bulb", { scale: 0.2, color: 0xffe768 })
}) {}
/** A camera looks along -z from where the node is that adds it. */
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 2, z: 8 })
    yield* Draw3D.Camera.add("Camera")
  })
}) {}
class StreetView extends Node.Service<StreetView>()("StreetView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Street>) {
    yield* Eye.add("Eye")
    yield* Node.follow(Lamp, LampView)
    yield* Aim.add("Aim")
  })
}) {}
```

`Node.follow` draws every lamp below the street, each around its own origin and where its `Node3D` pose is. Load a model with `const car = yield* Node.load(Three.gltf("/car.glb"))`, and give it to a `Draw3D.Model` as `model`. It is not drawn before it is loaded. To [pose its joints](https://arcadekit.dev/guides/renderers/#pose-the-joints-of-a-model) from code, give it `joints` in place of `model`. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` makes a page of one game. For menus and HTML controls, [put HTML around the canvas](https://arcadekit.dev/guides/first-node/#put-html-around-the-canvas). See [Draw a game of many nodes](https://arcadekit.dev/guides/renderers/#draw-a-game-of-many-nodes).

Put what needs a camera of its own into a node with `Draw3D.layer`. It lies over everything else, with its own lights and depth:

```ts
class Aim extends Node.Service<Aim>()("Aim", {
  make: Effect.gen(function*() {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 180 })
    yield* Draw3D.Plane.add("Cross", { position: [0, 0, -1], scale: 4, color: 0xffffff })
  })
}) {}
```

See [Put a HUD or a weapon over a 3D world](https://arcadekit.dev/guides/renderers/#put-a-hud-or-a-weapon-over-a-3d-world). Use `Three.paint` in a node to draw many things from one list, such as with `h.instances`.

`Three.gltf` creates an asset reference for a self-contained GLB or embedded glTF. Caller-supplied geometries and materials stay caller-owned.

Put a picture on a box, sphere or plane with `map`. `tile` is how large one picture is, in the units of `scale`:

```ts
const bricks = Three.texture("/bricks.png")

class Platform extends Node.Service<Platform>()("Platform", {
  make: Effect.gen(function*() {
    const map = yield* Node.load(bricks)
    yield* Draw3D.Box.add("Platform", { map, tile: 1, scale: [8, 0.5, 3], lit: true })
  })
}) {}
```

`scroll` moves the picture, for water or a belt. See [Put a picture on a shape](https://arcadekit.dev/guides/renderers/#put-a-picture-on-a-shape).

The clear parts of a `map` are cut out, which is right for leaves and fences. Every pixel is then either opaque or not there, so the order in which they are drawn does not matter. For a `Draw3D.Mesh`, give your material an `alphaTest`, such as `new MeshStandardMaterial({ map, alphaTest: 0.5 })`. A glTF material with the alpha mode `MASK` does the same. A shape with an `opacity` below 1 or `alpha: "blend"` never hides what is behind it.

A box, sphere or plane that lies on something else at the same place, such as a mark on the ground, needs `above: 1`, or the two of them flicker. What lies on the mark gets `2`. For a material of your own, set its `polygonOffset`. What is far away flickers less with a larger `near` on the camera.

Transforms accept Euler angles in `rotation` or an XYZW unit quaternion in `quaternion`. For a pose from `arcadekit/physics/3d`, pass `{ position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose)) }` using `Vec3` and `Quat` from `arcadekit/math`.

## Lighting and post-processing

Give a `Draw3D.DirectionalLight`, `SpotLight` or `PointLight` a `shadow`, set `castShadow` on what stands in its way, and `receiveShadow` on lit surfaces. A sun shines `from` a direction and has shadows around its node, at least as far as `shadow.reach`. A lamp shines as far as its own `reach`, which it needs for a shadow. `mapSize`, `softness` and `bias` have defaults that fit each other. Provide `Three.configure({ graph }).layer` for render passes. `Draw3D.Fog.add("Haze", { color, density })` puts fog in the picture. With `{ color, near, far }` it goes evenly from one distance to the other. Lit primitives support `roughness`, `metalness` and `emissive`. Provide an environment texture through the renderer settings. A `Draw3D.Model` accepts named `morphs` weights and `clips`, the animations of a glTF model with a time and a weight each, such as the pose of a player from `arcadekit/animation`. See [Animate a model](https://arcadekit.dev/guides/renderers/#animate-a-model). `Draw3D.range({ from: 0, to: 40 })` draws a node only that far from the camera, for a simpler model far away. In `Three.paint`, `Three.lod(distance, [[0, near], [12, far]])` selects detail at inclusive distances. Pass `{ from, margin }` as well, with what is shown now, so that it does not flicker at 12.

Build a graph once, outside of every node. `RenderGraph.surface()` reads the composed image, including every layer. A shader returns a color image that other shaders can reuse.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.shader({
  uniforms: { picture: RenderGraph.surface(), tint: [1, 0.9, 0.8] },
  fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
})
const layer = Three.configure({ graph }).layer
```

For a depth-aware effect, create `const world = RenderGraph.panel()` and use `Draw3D.Camera.add("Camera", { panel: world })`. The effect then applies to what this camera draws, and a `Draw3D.layer` over it stays as it is. Bind `world.color` and `world.depth` in `uniforms`. A callback such as `inverseProjection: ({ camera }) => camera.projectionMatrixInverse` reads the camera that drew it. Pass `samples: 4` to `panel` or `surface` for smooth edges. `antialias` of `Three.configure` does not reach what a graph reads. The renderer owns targets and materials through resize, recovery and disposal.

See the [render passes guide](https://arcadekit.dev/guides/lighting/) for composition and migration.
