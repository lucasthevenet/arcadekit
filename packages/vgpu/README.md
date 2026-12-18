# @arcadekit/vgpu

WebGPU views for [Arcadekit](https://github.com/lucasthevenet/arcadekit) using [vgpu](https://vgpu.sh). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `vgpu@^0.6.0`. Use a WebGPU-capable browser on HTTPS or localhost.

```ts
import { Vgpu } from "@arcadekit/vgpu"
import { BrowserHost } from "arcadekit/browser"

const screen = Vgpu.configure({ background: 0x20233f }).scene(Rink).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const run = BrowserHost.run(screen, {}, canvas)
```

Parent and leaf views receive `(h, model)`. Return drawing nodes and child placements together in paint order. Use `null` to skip a node. For a shared surface, use `Vgpu.scene(root).make({ size, view: h => [h.children.track(Track), h.children.pause(Menu)] })`. Build each child with `Vgpu.scene(child).make({ view })`. Children inherit the root size and paint in placement order. The browser host owns the game clock. The adapter submits a single vgpu frame with the visible panels in order. Each panel has its own set of unique keys.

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

const screen = Vgpu.scene(Rink).make({
  size: [320, 180],
  view: (h, model) => [
    h.effect("sky", sky, { color: [0.05, 0.12, 0.22, 1] }),
    h.circle("skater", { x: model.x, y: 90, radius: 8, fill: 0x52dfc4 })
  ]
})
```

`Vgpu.configure` accepts `init` options for vgpu, `background`, `pixelRatio`, `antialias`, `scaleMode`, `onError` and `beforeRender(gpu, surface)`. The adapter requests a fresh device on loss and rebuilds from the latest frame and leased images. Recreate any caller-owned GPU resources for a new device. Closing the scope disposes the surface, pipelines, textures, buffer and device.

If startup fails, `BrowserHost.mountEffect` reports `Renderer.Unavailable`. You can choose another adapter explicitly. Use a fresh canvas when switching context types. TypeScript projects using NodeNext or exact optional properties may need `skipLibCheck` for vgpu 0.6 and wgpu-matrix.
