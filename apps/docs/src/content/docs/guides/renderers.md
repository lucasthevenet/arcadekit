---
title: "Draw with PixiJS, Three.js or vgpu"
topics: [pixi, three, vgpu, browser]
---

Import the renderer from its scoped package. The former `arcadekit/pixi` and `arcadekit/three` subpaths have been removed. Canvas and headless apps only need the core and Effect.

| Renderer package | Packages tested |
| --- | --- |
| [`@arcadekit/pixi`](../../../../../../packages/pixi/README.md) | `pixi.js@8.23.0` |
| [`@arcadekit/three`](../../../../../../packages/three/README.md) | `three@0.187.0` and `@types/three@0.187.0` for TypeScript |
| [`@arcadekit/vgpu`](../../../../../../packages/vgpu/README.md) | `vgpu@0.6.0` in a WebGPU-capable browser |

Use `RinkLogic` from [A first scene](/guides/scene/) to draw the skater as a 2D circle or a lit 3D sphere. Each view uses its own rendering library's coordinates. Pass any of them to `Browser.game` for a page that is one game, or place it in [an HTML view](/guides/scene/#put-html-around-the-canvas).

```ts
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"

const side = Pixi.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.container("rink",
    h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 }))
})

const webgpu = Vgpu.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const front = Three.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.directionalLight("sun", { position: [2, 3, 5], intensity: 3 }),
    h.sphere("skater", {
      position: [h.lerp(m => m.x) - 160, 0, -10], scale: 16, color: 0x52dfc4, lit: true
    }))
})
```

To try a view, pass `Browser.game(front)` to `Browser.run` with `actions: [Pad]`, as in [Draw the same scene](/guides/scene/#draw-the-same-scene). Swap `front` for `side` or `webgpu` to change the renderer while keeping the same controls. WebGPU requires a secure context such as localhost or HTTPS.

## Fill the window

A panel with `size: "fill"` follows its element instead of having a size of its own. Let the page's CSS stretch the canvas over the window:

```css
body { margin: 0 }
canvas { position: fixed; inset: 0 }
```

`h.size` is then the size of the window now, in CSS pixels. This view keeps the whole rink in sight, as large as it fits:

```ts
const full = Pixi.scene(RinkLogic).make({
  size: "fill",
  view: h => {
    const [width, height] = h.size
    const scale = Math.min(width / 320, height / 180)
    return h.container("rink", { x: (width - 320 * scale) / 2, y: (height - 180 * scale) / 2, scale },
      h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 }))
  }
})
```

A Three.js camera needs no scale. It keeps its `height` and shows more of the world to the sides when the window is wider.

- **Pixels.** The drawing buffer is `h.size` times the display's pixel ratio times `resolution()`, rounded to whole pixels. Set `pixelRatio` in `configure` to use your own ratio in place of the display's, for example 1 for a slow GPU. Vgpu lowers the ratio for an element larger than the GPU's largest texture.
- **Layout.** The canvas takes the width and height of the element around it. A `width`, `height` or `aspect-ratio` in your CSS wins. In an element without a height, the canvas is twice as wide as it is high.
- **Resizing.** The host draws the newest frame again at the new size before the browser paints, so no blank or stretched frame shows. A canvas that is hidden keeps the size it had, and one that starts hidden is drawn once it shows.
- **Pointers.** `Input.pointer("x", { surface: true })` follows the same size, also when the canvas changes under a pointer that rests. `(h.input.X + 1) / 2 * h.size[0]` is its place in the view.
- **Children.** Panels drawn inside read the same `h.size`. The first commit comes before the canvas is on the page, so `h.size` is `[0, 0]` when it asks which children to place, and always in `Story.run`.

The size belongs to one machine. Keep it out of a simulation, which has to run the same everywhere.

`Canvas`, `Pixi`, `Three` and `Vgpu` can all fill an element. With another renderer that cannot, `Browser.run` fails with a `Renderer.Unavailable` that says so.

## Draw several scenes together

Canvas, Pixi, Three and Vgpu all call `view(h, model)` for roots and children. Use the renderer's own commands anywhere in the returned array, including between two child placements. Use `h.props`, `h.world` and `h.assets` for the data declared by the scene and its view. A single node, a single placement or `null` also works. The outermost panel supplies `size` and opens the device for all of its children, which need no size of their own.

Return `h.children.track(Track)` to show a child the logic selected, and `h.place(Score)` to add a local scene that only this view needs. Choose a view from the current model, for example `h.children.track(model.night ? NightTrack : DayTrack)`. Both must use the child's logic and the parent's renderer. [Draw several scenes on one canvas](/guides/composition/#draw-several-scenes-on-one-canvas) shows a background and an overlay.

To combine different renderers or HTML controls, write a [`Browser` view](/guides/scene/#put-html-around-the-canvas) and give each viewport its own sized panel.

**Keys and ownership.** A run of adjacent drawing nodes forms one panel. A child placement starts a separate panel, so a parent can paint on either side of the child. Keys must be unique among siblings. PixiJS and Three.js keep a native tree per visible scene instance. Compatible nodes retain their native objects across frames and sibling reordering. Changing a node's kind, removing it or replacing the scene retires that object. The vgpu adapter uses a flat draw list with keyed shader bindings per scene. A surface holds a lease for every panel it draws that declared a manifest, and gives one back when it stops drawing that panel.

- `Pixi` draws `rect`, `circle`, `text`, `sprite` and `batch` nodes inside containers. Register a bitmap with `Pixi.scene(RinkLogic).withAssets({ car: Asset.texture("/car.png") })` and draw `h.sprite("car", h.assets.car, { frame: [0, 0, 24, 16] })`. The asset store owns the bitmap. Use `Pixi.configure({ scaleMode: "nearest" })` for pixel art. Native Pixi textures retain their own sampling and ownership.
- `Three` supports one perspective or orthographic camera per panel, defaulting to a perspective camera at `[0, 0, 5]`. For a depth-aware effect, [bind a render graph to the camera](/guides/lighting/#outline-a-world-and-leave-the-hud-alone). Boxes, planes and spheres have unit dimensions and use unlit materials unless `lit: true`. Add ambient, directional or point lights as needed. Supply your own geometry and material to `h.mesh` or `h.instances` and dispose them after their last use.
- `Three.gltf("/car.glb")` loads a self-contained GLB or embedded glTF with the asset store. Use it in `withAssets` and pass `h.assets.car` to `h.model`. Instances have separate transforms and skeletons. The store releases shared geometry, materials and textures on eviction. External image and buffer URLs fail at decode. The store accounts for the encoded byte length. GPU memory and decoded model sizes are outside that estimate.
- [`Vgpu`](../../../../../../packages/vgpu/README.md) submits one WebGPU frame with panels in scene order. It batches adjacent rectangles, circles and sprites sharing an image. Use `h.batch(key, image, count, write)` for explicit instance data, with `null` as the image for solid rectangles. Use `h.effect` for a prepared WGSL fragment shader or `h.draw(key, options, bindings, call)` for a custom vgpu draw. Prepare a shader with `prepareShader` from `@vgpu/wgsl/prepare`. The built-in shapes require no shader loader. `Vgpu.configure` takes the `format`, `colorSpace` and `alphaMode` of the canvas, for a float format, Display P3 or a canvas that shows the page behind it.
- For large groups in PixiJS and Three.js, write directly into retained particles with `h.batch(key, image, count, (particle, i) => { ... })` or instance transforms with `h.instances(key, geometry, material, count, (matrix, i) => { ... })`. Write all changing particle fields each frame. The instance callback gets a scratch matrix reset to identity for each index.

**Surface lifetime.** One clock drives every surface of the page. `h.size` is the logical size of the surface a panel draws on. `Pixi.configure`, `Three.configure` and `Vgpu.configure` accept `pixelRatio` (default 1, or the display's own for a panel that [fills its element](#fill-the-window)), `background`, `antialias` and a synchronous `beforeRender` hook. The hook receives `(stage, renderer)` in PixiJS, `(scene, camera, renderer)` per panel in Three.js or `(gpu, surface)` in vgpu. Native references can change on remount or recovery. Keep them out of game state.

WebGL and WebGPU startup failures use `Renderer.Unavailable` from `arcadekit/browser`. During context or device loss the game continues ticking and presentation pauses. WebGL rebuilds the visible tree on restoration. The vgpu adapter requests a new WebGPU device, then rebuilds pipelines and reuploads active images from their asset leases. For another backend, `Renderer.define({ draw, open })` combines a drawing vocabulary with a scoped device. `open` receives the canvas and its logical size, and the device draws each frame in `present`. Give the device a `resize(size, ratio)` to support `size: "fill"`. Remember the size there and change the drawing buffer in `present`, because a new buffer is blank until something is drawn on it. `Renderer.pixelRatio(settings, ratio)` is the ratio to draw with.

Run `pnpm run test:renderers` with Playwright Chromium, `/usr/bin/chromium` or a binary selected by `CHROMIUM_PATH`. The browser checks movement, cleared pixels, object reuse, a changing resolution, an element that changes its size, five forced losses per renderer and a second mount in the same element.

PixiJS 8.23's bitmap font declarations and vgpu 0.6's optional depth declarations conflict with `exactOptionalPropertyTypes`. The wgpu-matrix declarations also contain extensionless ESM imports. If you encounter these dependency errors, enable `skipLibCheck` in your TypeScript configuration.
