---
title: "Three.js lighting and render passes"
topics: [three]
---

A render graph turns a camera image or a whole surface into a new color image. Create the graph once outside the view. Pass its final image to `Three.configure({ graph })` on the root renderer.

## Outline a world and leave the HUD alone

Bind a panel to the world camera. Draw the HUD after the child view so the outline applies only to the world.

```ts
import { Scene } from "arcadekit"
import { RenderGraph, Three } from "@arcadekit/three"

const WorldLogic = Scene.simulation({ name: "World" }).logic({})
const GameLogic = Scene.simulation({ name: "Game" }).logic({
  children: () => ({ world: Scene.child(WorldLogic) })
})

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

const Board = Three.scene(WorldLogic).make({
  view: h => [
    h.camera("eye", { fov: 50, panel: world }),
    h.plane("back", { scale: 4, color: 0x51dfcc }),
    h.box("tile", { position: [0, 0, 1], color: 0x51dfcc })
  ]
})

const screen = Three.configure({ graph }).scene(GameLogic).make({
  size: [640, 360],
  view: h => [
    h.children.world(Board),
    h.camera("hud", { projection: "orthographic", height: 360 }),
    h.plane("marker", { position: [0, 150, 0], scale: [60, 6, 1], color: 0xff7755 })
  ]
})
```

The plane and box have the same color. The shader uses `fwidth` to find sharp changes in depth between nearby pixels. Adjust the threshold to suit the camera’s clip planes. It runs after the world draw, while its depth is available, before the HUD clears depth and draws with its own camera.

A panel is a shared description. If two visible children use `Board`, each gets an independent camera, targets and graph execution. Omitting a child skips its passes. A camera without a matching panel draws normally. See [drawing several scenes together](/guides/renderers/#draw-several-scenes-together) for how placements divide the surface into panels.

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

Panel passes start on transparent black. Return premultiplied color and preserve alpha so earlier content shows through. The output blends over earlier panels at the original placement. An opaque scene background covers earlier panels.

## Share intermediate images

A function can branch and recombine images. For a soft glow, send the outlined picture to both a quarter-resolution blur and the final shader. The graph evaluates the outline once per matching panel. Each graph uses a single source. Keep a reference to its depth if a later shader needs it.

Pass `scale` for a fraction of the drawing buffer dimensions or `hdr: true` for half-float color on supporting devices. These options apply to sources and intermediate shaders. The final shader writes at full resolution with output color conversion.

## Process the whole surface

Use `RenderGraph.surface()` for a color effect that includes overlays. It runs once after all panels draw. There is no single camera or depth image for a composed surface.

```ts
import { RenderGraph, Three } from "@arcadekit/three"

const graph = RenderGraph.shader({
  uniforms: { picture: RenderGraph.surface(), tint: [1, 0.9, 0.8] },
  fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * vec4(tint, 1.); }"
})
const renderer = Three.configure({ graph, shadows: true })
```

## Migrate existing graphs

Replace the named pass table and output key with image references. A scene pass covering every panel becomes `RenderGraph.surface()`. Replace each shader's string inputs with those images in `uniforms`, and pass the last shader to the root renderer. Choose `panel()` and bind the matching camera when an effect needs depth or must run before overlays.

The host scopes targets, textures and materials to the mounted renderer. A canvas placed with [`h.viewport`](/guides/scene/#put-html-around-the-canvas) and a scene run on its own with `Browser.game` use the same graph. Targets follow the drawing buffer on resize. Context loss pauses presentation and releases GPU resources. The next restored draw recreates them. Closing the scope releases the current resources.

## Lights and shadows

Enable `shadows` when configuring Three.js. Set `castShadow` on lights and meshes, `receiveShadow` on surfaces, and `lit: true` on primitives. `Three.lod(distance, [[0, near], [10, far]])` selects detail at inclusive distances. Environment maps remain caller-owned.

Run `pnpm run test:lighting` to check the WebGL output, `pnpm run test:renderers` for renderer lifetimes and graph recovery, and `pnpm run bench:lighting` for graph planning.
