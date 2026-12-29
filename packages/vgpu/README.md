# @arcadekit/vgpu

Draw the nodes of an [Arcadekit](https://github.com/lucasthevenet/arcadekit) page with WebGPU, using [vgpu](https://vgpu.sh). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `vgpu@^0.6.0`. Use a WebGPU-capable browser on HTTPS or localhost.

```ts
import { Effect } from "effect"
import { Input, Node } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"

class RinkView extends Node.Service<RinkView>()("RinkView", {
  make: ({ x }: Node.Observed<typeof Rink>) =>
    Draw2D.Circle.add("Skater", { x: Node.between(x), y: 90, radius: 8, fill: "#52dfc4" })
}) {}

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })
const run = Browser.run(Browser.game(RinkGame, RinkView, { size: [320, 180] }), element).pipe(
  Effect.provide([Vgpu.configure({ background: 0x20233f }).layer, Input.layer(PadKeys)]), Effect.scoped)
```

Use `Rink`, `RinkGame` and `Pad` from [A first node](https://arcadekit.dev/guides/first-node/). For menus and HTML controls, [put HTML around the canvas](https://arcadekit.dev/guides/first-node/#put-html-around-the-canvas). See [Draw a game of many nodes](https://arcadekit.dev/guides/renderers/#draw-a-game-of-many-nodes) for a page that follows them.

## Nodes that draw themselves

`Vgpu.layer` draws the nodes of `Draw2D`, and they look as they do with `Canvas.layer`. That includes text, CSS colors, cameras and layers:

```ts
class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: Effect.fn(function*(buoy: Node.Observed<typeof Buoy>) {
    yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "tomato" })
    yield* Draw2D.Text.add("Name", { x: 16, y: 4, value: "Buoy", font: "12px sans-serif", fill: "white" })
  })
}) {}

const run = Effect.scoped(Browser.run(Browser.surface(Page, { size: [320, 180] }), element)).pipe(
  Effect.provide(Vgpu.configure({ antialias: true }).layer))
```

`Page` follows the buoys with `Node.follow(Buoy, BuoyView, { in: match })`. Edges are only smooth with `antialias`. A canvas or a video is uploaded before each frame because it can change, so use an `ImageBitmap` for one that does not.

Use `Vgpu.paint` in a node to draw with the shapes below. Rectangles, circles, sprites and batches are drawn where the node is. `h.effect` and `h.draw` cover the whole surface. Their bindings can be a function that gets the place of the node, for a shader that follows it. `Draw2D.item({ opacity })` does not fade what they draw:

```ts
yield* Vgpu.paint(h => h.effect("glow", glow, (use, at) => ({ at: [at.x, at.y, at.angle, at.scale] })))
```

Those four numbers say all until something scales the node with `Draw2D.item({ scale })`. Then `angle` and `scale` are those of its x axis, and `at.matrix` is exact. A node that is scaled to nothing is not drawn, and neither are its `h.effect`, `h.draw` and `h.frame`.

## Shapes

- `h.rect`, `h.circle` and `h.sprite` use logical pixels. A `fill` is a number or a CSS color. A rectangle can have a `radius` and a `stroke: { color, width }` inside its edge. Circles use their center. Rectangles and sprites use their top-left corner, with rotation in radians about their center. Load a bitmap with `const car = yield* Node.load(Asset.texture("/car.png"))` and ask `yield* car` for it in the paint. Use `frame: [x, y, width, height]` for an atlas region.
- `h.batch(key, image, count, write)` writes into a reusable instance buffer. Pass `null` for colored rectangles. Each callback receives a reset scratch row and its index. Set `x`, `y`, `width`, `height`, `tint`, `alpha` and `rotation` directly. Do not hold onto the row.
- `h.effect(key, shader, bindings, blend)` runs a fullscreen fragment shader. Use a prepared `vgpu.ShaderSource`. Blend defaults to `"alpha"`.
- `h.draw(key, options, bindings, call)` uses native `vgpu.DrawOptions`. Keep the options object stable, update bindings per frame and supply call parameters such as `instances` in the final argument. The adapter owns the target. Custom GPU buffers and geometry remain caller-owned.
- `h.frame(key, run)` runs compute and offscreen passes of your own before the canvas is drawn. See [below](#run-passes-of-your-own).

The adapter ships a prepared shader for built-in shapes. For custom shaders use vgpu's WGSL bundler integration or `prepareShader` from `@vgpu/wgsl/prepare`, version `0.6.0`. Prepare each shader once, outside the node.

```ts
import { prepareShader } from "@vgpu/wgsl/prepare"

const sky = prepareShader(`
  @group(0) @binding(0) var<uniform> color: vec4f;
  @fragment fn fs_main() -> @location(0) vec4f { return color; }
`)

class Sky extends Node.Service<Sky>()("Sky", {
  make: () => Vgpu.paint(h => h.effect("sky", sky, { color: [0.05, 0.12, 0.22, 1] }))
}) {}
```

## Run passes of your own

`Vgpu.resource(make)` describes something on the GPU, such as a buffer, a target or a pipeline. `h.frame` runs passes with it, and the bindings of `h.effect` and `h.draw` take it as a value.

```ts
import * as V from "vgpu"

const points = Vgpu.resource(gpu => V.storage(gpu, 4096))
const image = Vgpu.resource(gpu => V.target(gpu, { size: [320, 180], depth: true }))
const step = Vgpu.resource((gpu, use) => V.compute(gpu, stepShader, { set: { points: use(points) } }))
const mesh = Vgpu.resource((gpu, use) => V.draw(gpu, { shader: meshShader, vertices: 6, set: { points: use(points) } }))

class FieldView extends Node.Service<FieldView>()("FieldView", {
  make: (field: Node.Observed<typeof Field>) => Vgpu.paint(h => Effect.map(field.wind, wind => [
    h.frame("field", ({ frame, use }) => {
      use(step).set({ wind })
      frame.computePass(pass => pass.dispatch(use(step), 64))
      frame.pass(use(image), use(mesh))
    }),
    h.effect("show", showShader, { image })
  ]))
}) {}
```

- Create a resource once, outside the node. The layer makes it on first use, and again after the device is lost.
- The callback of `h.frame` receives `{ frame, use, gpu, surface }`. It runs each time the canvas is drawn. `frame` is the open `vgpu.Frame`.
- The bindings of `h.effect` and `h.draw` can be a function of `use`, as in `use => ({ image: use(history).newest })`. It runs after every `h.frame`, so it can read what they computed.
- An `h.frame`, `h.effect` or `h.draw` keeps the resources it has used until the paint stops returning it. The layer then calls `dispose` or `destroy` on those that nothing else keeps, at the end of the next frame. Pass a second function to `Vgpu.resource` to release a value that has neither.
- All canvases of one `Vgpu.configure` share one device while the game runs. They share its resources, its uploaded images and its compiled pipelines, so a return to an earlier canvas compiles nothing again. Call `Vgpu.configure` once per game.

The [renderer guide](https://arcadekit.dev/guides/renderers/#run-compute-and-offscreen-passes-in-vgpu) has a complete example with its shaders.

## Settings

`Vgpu.configure` accepts `init` options for vgpu, `background`, `pixelRatio`, `antialias`, `scaleMode`, `onError` and `beforeRender(gpu, surface)`. The adapter requests a fresh device on loss and rebuilds from the latest frame and leased images. `beforeRender` receives the same `gpu` for every canvas. Recreate what you made there when `gpu` changes. A canvas that goes away disposes its surface and buffer. The device is disposed when the scope of the game closes.

Three more settings describe the canvas itself. Shapes, sprites, effects and custom draws work with any combination of them.

```ts
const vivid = Vgpu.configure({ format: "rgba16float", colorSpace: "display-p3" })
const overlay = Vgpu.configure({ alphaMode: "premultiplied" })
```

- `format` is the pixel format, by default the one the browser prefers. `"rgba16float"` keeps values that 8 bits would round or clamp.
- `colorSpace` is `"srgb"` or `"display-p3"`. Fills, tints, the background and shader output are numbers in that space. Images are converted to it and keep their colors.
- `alphaMode: "premultiplied"` without a `background` lets the page show through wherever nothing is drawn. The canvas is otherwise cleared to the background, which is opaque.

If startup fails, `Browser.run` fails with a `Renderer.Unavailable`. You can provide the layer of another renderer instead. Use a fresh canvas when switching context types. TypeScript projects using NodeNext or exact optional properties may need `skipLibCheck` for vgpu 0.6 and wgpu-matrix.
