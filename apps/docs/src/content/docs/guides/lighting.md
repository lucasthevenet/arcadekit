---
title: "Three.js lighting and render passes"
topics: [three]
---

A render graph turns a camera image or a whole surface into a new color image. Create the graph once, outside of every node. Pass its final image to `Three.configure({ graph })` and provide the `layer` of what it returns.

## Outline a world and leave the HUD alone

Bind a panel to the camera of the world, and put the HUD in a node with `Draw3D.layer`. Such a node is a picture with a camera, lights and depth of its own, over everything else. The outline then applies only to the world.

```ts
import { Effect } from "effect"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Draw3D, RenderGraph, Three } from "@arcadekit/three"

class Mill extends Node.Service<Mill>()("Mill", {
  make: Effect.gen(function*() {
    const angle = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => angle.update(angle => angle + 1.2 * dt)))
    return { angle: angle.get }
  })
}) {}

const world = RenderGraph.panel()
const graph = RenderGraph.shader({
  uniforms: { picture: world.color, depthMap: world.depth, ink: [0.05, 0.05, 0.2] },
  fragment: `vec4 shade(vec2 uv) {
    vec4 pixel = texture2D(picture, uv);
    float depth = texture2D(depthMap, uv).r;
    float edge = step(0.001, fwidth(depth));
    return vec4(mix(pixel.rgb, ink * pixel.a, edge), pixel.a);
  }`
})

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 5 })
    yield* Draw3D.Camera.add("Camera", { fov: 50, panel: world })
  })
}) {}
class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fn(function*({ angle }: { readonly angle: Node.Reading<number> }) {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 360 })
    yield* Draw3D.Plane.add("Turn", {
      position: [0, 150, -1], color: 0xff7755, scale: Effect.map(angle, angle => [200 * (angle / (2 * Math.PI) % 1), 6, 1])
    })
  })
}) {}
class MillView extends Node.Service<MillView>()("MillView", {
  make: Effect.fn(function*(mill: Node.Observed<typeof Mill>) {
    const angle = Node.between(mill.angle)
    yield* Eye.add("Eye")
    yield* Draw3D.DirectionalLight.add("Sun", { from: [0, 0, 1], intensity: 3 })
    yield* Draw3D.Plane.add("Back", { scale: 4, color: 0x51dfcc, lit: true })
    yield* Draw3D.Box.add("Sail", {
      position: [0, 0, 1], rotation: Effect.map(angle, angle => [0, 0, angle]), color: 0x51dfcc, lit: true
    })
    yield* Hud.add("Hud", { angle })
  })
}) {}

export const play = (element: HTMLElement) =>
  Browser.run(Browser.game(Node.simulation(Mill), MillView, { size: [640, 360] }), element).pipe(
    Effect.provide(Three.configure({ graph }).layer), Effect.scoped
  )
```

The plane and box have the same color. The shader uses `fwidth` to find sharp changes in depth between nearby pixels. Adjust the threshold to suit the camera’s clip planes. It runs after the world is drawn, while its depth is available, and before the HUD clears the depth and draws with its own camera. The sun lights the world alone. The bar needs no light, because it is not `lit`.

A panel is a shared description. If the cameras of two layers or of two surfaces are bound to it, each gets targets and a graph execution of its own. A camera without a matching panel draws normally, and its passes are skipped. See [the rules of a layer](/guides/renderers/#put-a-hud-or-a-weapon-over-a-3d-world).

## Write a shader

The renderer supplies a full-screen quad. Define `vec4 shade(vec2 uv)` in GLSL. The keys in `uniforms` become GLSL uniform names. The renderer generates their declarations. Here is a depth visualization for either an orthographic or a perspective camera.

```ts
import { RenderGraph } from "@arcadekit/three"

const depthView = ({ color, depth }: RenderGraph.Panel) => RenderGraph.shader({
  uniforms: {
    picture: color,
    depthMap: depth,
    inverseProjection: ({ camera }) => camera.projectionMatrixInverse,
    distanceLimit: 20
  },
  fragment: `vec4 shade(vec2 uv) {
    float z = texture2D(depthMap, uv).r;
    vec4 p = inverseProjection * vec4(uv * 2. - 1., z * 2. - 1., 1.);
    float shadeValue = clamp(-p.z / p.w / distanceLimit, 0., 1.);
    float alpha = texture2D(picture, uv).a;
    return vec4(vec3(shadeValue) * alpha, alpha);
  }`
})

const panel = RenderGraph.panel()
const graph = panel.pipe(depthView)
```

- **Images** such as `panel.color`, `panel.depth` and a previous shader result become `sampler2D` uniforms. Referencing depth requests a depth texture. Color-only graphs keep ordinary depth testing without that texture.
- **Values** can be numbers, tuples of two to four numbers or Three.js `Matrix4` objects. They map to `float`, `vec2`, `vec3`, `vec4` and `mat4`.
- **Callbacks** compute one value synchronously when the pass runs. Keep its GLSL type stable. Read `time` in seconds, `renderer` and the original source `target`. Panel callbacks also receive the source `scene` and `camera`. Borrow these objects only for the callback. Keep draws and resource management in the renderer.
- **Built-ins** include `float time` in presentation seconds and `vec2 resolution` in pixels for the current pass.

Panel passes start on transparent black. Return premultiplied color and preserve alpha, so the `background` of the canvas shows through. An opaque background of the Three.js scene covers it.

## Smooth the edges

What a graph reads has one sample per pixel, so every edge of a shape is a staircase. Give the panel or the surface `samples: 4`:

```ts
import { RenderGraph } from "@arcadekit/three"

const world = RenderGraph.panel({ samples: 4 })
```

- **`antialias` of `Three.configure`** smooths only what is drawn right on the canvas. With a surface nothing is, so leave it off. With a panel, set it as well if a HUD beside the panel needs smooth edges.
- **The cost** is memory. With 4 samples at 1920 × 1080 the card keeps 66 MB more, or 100 MB with `hdr`. Every camera that is bound to a panel has a source of its own. Each layer of a surface costs one more copy.
- **A card with fewer samples** uses the most that it has. With `hdr` some cards have none, and then the edges stay as they are.
- **Depth is not mixed.** On an edge, `panel.depth` is that of one shape, so a line that a shader finds in the depth stays a staircase. If the line is only on the nearer side of a step, as with `max(neighbors) - depth`, a thin rim of mixed color shows beside it. Draw it on both sides of the step to cover the rim.
- **A texture with an `alphaTest`** is cut inside of a shape, so its edges stay as they are too. Set `alphaToCoverage: true` on the material to smooth them.

## Share intermediate images

A function can branch and recombine images. For a soft glow, send the outlined picture to both a quarter-resolution blur and the final shader. The graph evaluates the outline once per frame of a surface. Each graph uses a single source. Keep a reference to its depth if a later shader needs it.

Pass `scale` for a fraction of the drawing buffer dimensions or `hdr: true` for half-float color on supporting devices. These options apply to sources and intermediate shaders, and `samples` only to sources. The final shader writes at full resolution with output color conversion.

## Process the whole surface

Use `RenderGraph.surface()` for a color effect that includes the `background`. It runs once, after the world and every layer are drawn, and needs no panel on the camera. It has no camera or depth image.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.shader({
  uniforms: { picture: RenderGraph.surface(), tint: [1, 0.9, 0.8] },
  fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
})
const renderer = Three.configure({ graph })
```

## Migrate existing graphs

Replace the named pass table and output key with image references. A pass that covers the whole canvas becomes `RenderGraph.surface()`. Replace each shader's string inputs with those images in `uniforms`, and pass the last shader to `Three.configure`. Choose `panel()` and bind the matching camera when an effect needs the depth or the camera.

The host scopes targets, textures and materials to the mounted renderer. Every surface below the layer uses the same graph, also one placed with [`h.viewport`](/guides/first-node/#put-html-around-the-canvas). Targets follow the drawing buffer on resize. Context loss pauses presentation and releases GPU resources. The next restored draw recreates them. Closing the scope releases the current resources.

## Lights and shadows

Give a light a `shadow`. Set `castShadow` on what stands in its way, and `receiveShadow` and `lit: true` on what the shadow falls on. This is a sun over a world that is larger than its shadows, and a torch in the hand of the player:

```ts
class HeroView extends Node.Service<HeroView>()("HeroView", {
  make: Effect.fn(function*(hero: Node.Observed<typeof Hero>) {
    yield* Draw3D.Box.add("Body", { scale: [0.6, 1.8, 0.4], lit: true, castShadow: true })
    yield* Draw3D.SpotLight.add("Torch", {
      position: [0.3, 0.4, -0.3], reach: 25, angle: 0.4, intensity: Effect.map(hero.torch, on => on ? 200 : 0), shadow: {}
    })
    yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 3, 2], intensity: 3, shadow: { reach: 40, mapSize: 2048 } })
  })
}) {}
```

- **A sun** comes `from` a direction, which is the same everywhere. Its shadows are around its node, at least as far as `reach`. They follow the node in whole pixels of the map, so they do not crawl. When several players have a view, put the sun in a node of its own instead, and let that follow the one who watches with `Node3D.bind`. Two suns are twice as bright.
- **A lamp** stands at a place and shines as far as `reach`. `SpotLight` shines along -z of its node, or to a point with `lookAt`. It draws one map, and a `PointLight` draws six. A lamp without a `shadow` needs no `reach`.
- **Fine or soft.** A small `reach` and a large `mapSize` show fine things. `softness` is the width of the edge in units of the world. What is lower than that may throw no shadow.
- **Off and on.** Set `intensity` to 0. Then the map is not drawn again, and nothing has to be compiled when the light comes back.
- **Slow cards.** `Three.configure({ shadows: false })` leaves out all shadows.
- **Lights of your own** that `beforeRender` adds, and those in a glTF model, keep the settings of three.js.

`Three.lod(distance, [[0, near], [10, far]])` selects detail at inclusive distances. Keep the result in a state and hand it back: `detail.update(from => Three.lod(distance, bands, { from, margin: 0.5 }))`. It then changes to `far` at 10.5 and back to `near` below 9.5, so a camera that rests near 10 does not make the model flicker. Environment maps remain caller-owned.

Run `pnpm run test:lighting` to check the WebGL output, `pnpm run test:renderers` for renderer lifetimes and graph recovery, and `pnpm run bench:lighting` for graph planning.
