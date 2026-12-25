# @arcadekit/vgpu

WebGPU views for [Arcadekit](https://github.com/lucasthevenet/arcadekit) using [vgpu](https://vgpu.sh). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `vgpu@^0.6.0`. Use a WebGPU-capable browser on HTTPS or localhost.

```ts
import { Vgpu } from "@arcadekit/vgpu"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const RinkView = Vgpu.configure({ background: 0x20233f }).scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const run = Effect.scoped(Browser.run(Browser.game(RinkView), element, { actions: [Pad] }))
```

A view receives `(h, model)`. Return drawing nodes and child placements together in paint order, and `null` to skip a node. To draw a tree on one surface, draw each child the logic selected with `h.children.track(Track)`, where `Track` is `Vgpu.scene(TrackLogic).make({ view })`. Children inherit the root's `size` and paint in placement order. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` opens one simulation and plays it. A game with menus has a `Scene.local` root of its own. See [Compose scenes](https://arcadekit.dev/guides/composition/). The adapter submits a single vgpu frame with the visible panels in order. Each panel has its own set of unique keys.

- `h.rect`, `h.circle` and `h.sprite` use logical pixels. Circles use their center. Rectangles and sprites use their top-left corner, with rotation in radians about their center. Use `withAssets` to load bitmaps and `frame: [x, y, width, height]` for an atlas region.
- `h.batch(key, image, count, write)` writes into a reusable instance buffer. Pass `null` for colored rectangles. Each callback receives a reset scratch row and its index. Set `x`, `y`, `width`, `height`, `tint`, `alpha` and `rotation` directly. Do not hold onto the row.
- `h.effect(key, shader, bindings, blend)` runs a fullscreen fragment shader. Use a prepared `vgpu.ShaderSource`. Blend defaults to `"alpha"`.
- `h.draw(key, options, bindings, call)` uses native `vgpu.DrawOptions`. Keep the options object stable, update bindings per frame and supply call parameters such as `instances` in the final argument. The adapter owns the target. Custom GPU buffers and geometry remain caller-owned.
- `h.frame(key, run)` runs compute and offscreen passes of your own before the canvas is drawn. See [below](#run-passes-of-your-own).

The adapter ships a prepared shader for built-in shapes. For custom shaders use vgpu's WGSL bundler integration or `prepareShader` from `@vgpu/wgsl/prepare`, version `0.6.0`. Prepare each shader once, outside the view.

```ts
import { prepareShader } from "@vgpu/wgsl/prepare"

const sky = prepareShader(`
  @group(0) @binding(0) var<uniform> color: vec4f;
  @fragment fn fs_main() -> @location(0) vec4f { return color; }
`)

const RinkView = Vgpu.scene(RinkLogic).make({
  size: [320, 180],
  view: (h, model) => [
    h.effect("sky", sky, { color: [0.05, 0.12, 0.22, 1] }),
    h.circle("skater", { x: model.x, y: 90, radius: 8, fill: 0x52dfc4 })
  ]
})
```

## Run passes of your own

`Vgpu.resource(make)` describes something on the GPU, such as a buffer, a target or a pipeline. `h.frame` runs passes with it, and the bindings of `h.effect` and `h.draw` take it as a value.

```ts
import * as V from "vgpu"

const points = Vgpu.resource(gpu => V.storage(gpu, 4096))
const image = Vgpu.resource(gpu => V.target(gpu, { size: [320, 180], depth: true }))
const step = Vgpu.resource((gpu, use) => V.compute(gpu, stepShader, { set: { points: use(points) } }))
const mesh = Vgpu.resource((gpu, use) => V.draw(gpu, { shader: meshShader, vertices: 6, set: { points: use(points) } }))

const FieldView = Vgpu.scene(FieldLogic).make({
  size: [320, 180],
  view: (h, model) => [
    h.frame("field", ({ frame, use }) => {
      use(step).set({ wind: model.wind })
      frame.computePass(pass => pass.dispatch(use(step), 64))
      frame.pass(use(image), use(mesh))
    }),
    h.effect("show", showShader, { image })
  ]
})
```

- Create a resource once, outside the view. The adapter makes it on first use, and again after the device is lost.
- The callback of `h.frame` receives `{ frame, use, gpu, surface }`. It runs each time the panel is drawn. `frame` is the open `vgpu.Frame`.
- The bindings of `h.effect` and `h.draw` can be a function of `use`, as in `use => ({ image: use(history).newest })`. It runs after all frame nodes, so it can read what they computed.
- A node keeps the resources it has used until it goes away. The adapter then calls `dispose` or `destroy` on those that no other node keeps, at the end of the next frame. Pass a second function to `Vgpu.resource` to release a value that has neither.
- All panels of one `Vgpu.configure` share one device while the game runs. They share its resources, its uploaded images and its compiled pipelines, so a return to an earlier panel compiles nothing again. Call `Vgpu.configure` once per game.

The [renderer guide](https://arcadekit.dev/guides/renderers/#run-compute-and-offscreen-passes-in-vgpu) has a complete example with its shaders.

## Settings

`Vgpu.configure` accepts `init` options for vgpu, `background`, `pixelRatio`, `antialias`, `scaleMode`, `onError` and `beforeRender(gpu, surface)`. The adapter requests a fresh device on loss and rebuilds from the latest frame and leased images. `beforeRender` receives the same `gpu` in every panel. Recreate what you made there when `gpu` changes. A panel that goes away disposes its surface and buffer. The device is disposed when the scope of the game closes.

Three more settings describe the canvas itself. Shapes, sprites, effects and custom draws work with any combination of them.

```ts
const vivid = Vgpu.configure({ format: "rgba16float", colorSpace: "display-p3" })
const overlay = Vgpu.configure({ alphaMode: "premultiplied" })
```

- `format` is the pixel format, by default the one the browser prefers. `"rgba16float"` keeps values that 8 bits would round or clamp.
- `colorSpace` is `"srgb"` or `"display-p3"`. Fills, tints, the background and shader output are numbers in that space. Images are converted to it and keep their colors.
- `alphaMode: "premultiplied"` without a `background` lets the page show through wherever nothing is drawn. The canvas is otherwise cleared to the background, which is opaque.

If startup fails, `Browser.run` fails with the `Renderer.Unavailable` of the panel. You can choose another adapter explicitly. Use a fresh canvas when switching context types. TypeScript projects using NodeNext or exact optional properties may need `skipLibCheck` for vgpu 0.6 and wgpu-matrix.
