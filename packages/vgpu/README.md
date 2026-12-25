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

`Vgpu.configure` accepts `init` options for vgpu, `background`, `pixelRatio`, `antialias`, `scaleMode`, `onError` and `beforeRender(gpu, surface)`. The adapter requests a fresh device on loss and rebuilds from the latest frame and leased images. Recreate any caller-owned GPU resources for a new device. Closing the scope disposes the surface, pipelines, textures, buffer and device.

Three more settings describe the canvas itself. Shapes, sprites, effects and custom draws work with any combination of them.

```ts
const vivid = Vgpu.configure({ format: "rgba16float", colorSpace: "display-p3" })
const overlay = Vgpu.configure({ alphaMode: "premultiplied" })
```

- `format` is the pixel format, by default the one the browser prefers. `"rgba16float"` keeps values that 8 bits would round or clamp.
- `colorSpace` is `"srgb"` or `"display-p3"`. Fills, tints, the background and shader output are numbers in that space. Images are converted to it and keep their colors.
- `alphaMode: "premultiplied"` without a `background` lets the page show through wherever nothing is drawn. The canvas is otherwise cleared to the background, which is opaque.

If startup fails, `Browser.run` fails with the `Renderer.Unavailable` of the panel. You can choose another adapter explicitly. Use a fresh canvas when switching context types. TypeScript projects using NodeNext or exact optional properties may need `skipLibCheck` for vgpu 0.6 and wgpu-matrix.
