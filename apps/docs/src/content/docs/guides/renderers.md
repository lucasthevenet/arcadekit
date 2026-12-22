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

The same `Rink` can draw a 2D circle or a lit 3D sphere. Each view uses its own rendering library's coordinates. Pass any screen to `BrowserHost.mountEffect(screen, {}, canvas)`, `BrowserHost.mount` or `BrowserHost.run`.

```ts
import { Input } from "arcadekit"
import { Rink } from "./examples/rink/rink.ts"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"

const bindings = { steer: Input.keys("ArrowLeft", "ArrowRight") }
const side = Pixi.scene(Rink).make({
  size: [320, 180], bindings,
  view: h => h.container("rink",
    h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 }))
})

const webgpu = Vgpu.scene(Rink).make({
  size: [320, 180], bindings,
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const front = Three.scene(Rink).make({
  size: [320, 180], bindings,
  view: h => h.group("rink",
    h.camera("eye", { projection: "orthographic", height: 180 }),
    h.directionalLight("sun", { position: [2, 3, 5], intensity: 3 }),
    h.sphere("skater", {
      position: [h.lerp(m => m.x) - 160, 0, -10], scale: 16, color: 0x52dfc4, lit: true
    }))
})
```

The [PixiJS](../../../../../../examples/circuit/pixi-circuit.ts), [Three.js](../../../../../../examples/circuit/three-circuit.ts) and [vgpu](../../../../../../examples/circuit/vgpu-circuit.ts) versions of Coral Loop share one scene, course and restart action. Import `play` from any example and run `Effect.runFork(Effect.scoped(play(element)))` on localhost or HTTPS, where `element` is an empty `div` the host mounts its page into. Focus the canvas and press Space to send the car back to the start. Interrupt the fiber to close the host, which gives every asset lease back.

## Draw several scenes together

Canvas, Pixi, Three and Vgpu all call `view(h, model)` for roots and children. Use the renderer's own commands anywhere in the returned array, including between two child placements. Use `h.props`, `h.world` and `h.assets` for the data declared by the scene and its view. A single node, a single placement or `null` also works. Place each child at most once per surface. The root supplies `size` and opens the device for all of its children.

Return `h.children.track(Track)` to show the track. Choose a view from the current model or child status, for example `h.children.track(h.children.track.hosted ? RaceCircuit : TrainingGround)`. Both views must use the child's logic and the parent's renderer. The [shared surface example](/guides/composition/#mount-the-relay) shows how to paint a background and a pause overlay.

To combine different renderers or HTML controls, mount a [browser scene](/guides/game/#place-the-arena-in-a-view) and give each viewport its own sized renderer.

**Keys and ownership.** A run of adjacent drawing nodes forms one panel. A child placement starts a separate panel, so a parent can paint on either side of the child. Keys must be unique among siblings. PixiJS and Three.js keep a native tree per visible scene instance. Compatible nodes retain their native objects across frames and sibling reordering. Changing a node's kind, removing it or replacing the scene retires that object. The vgpu adapter uses a flat draw list with keyed shader bindings per scene. A surface holds a lease for every panel it draws that declared a manifest, and gives one back when it stops drawing that panel.

- `Pixi` draws `rect`, `circle`, `text`, `sprite` and `batch` nodes inside containers. Register a bitmap with `Pixi.scene(Rink).withAssets({ car: Asset.texture("/car.png") })` and draw `h.sprite("car", h.assets.car, { frame: [0, 0, 24, 16] })`. The asset store owns the bitmap. Use `Pixi.configure({ scaleMode: "nearest" })` for pixel art. Native Pixi textures retain their own sampling and ownership.
- `Three` supports one perspective or orthographic camera per panel, defaulting to a perspective camera at `[0, 0, 5]`. For a depth-aware effect, [bind a render graph to the camera](/guides/lighting/#outline-a-world-and-leave-the-hud-alone). Boxes, planes and spheres have unit dimensions and use unlit materials unless `lit: true`. Add ambient, directional or point lights as needed. Supply your own geometry and material to `h.mesh` or `h.instances` and dispose them after their last use.
- `Three.gltf("/car.glb")` loads a self-contained GLB or embedded glTF with the asset store. Use it in `withAssets` and pass `h.assets.car` to `h.model`. Instances have separate transforms and skeletons. The store releases shared geometry, materials and textures on eviction. External image and buffer URLs fail at decode. The store accounts for the encoded byte length. GPU memory and decoded model sizes are outside that estimate.
- [`Vgpu`](../../../../../../packages/vgpu/README.md) submits one WebGPU frame with panels in scene order. It batches adjacent rectangles, circles and sprites sharing an image. Use `h.batch(key, image, count, write)` for explicit instance data, with `null` as the image for solid rectangles. Use `h.effect` for a prepared WGSL fragment shader or `h.draw(key, options, bindings, call)` for a custom vgpu draw. The example uses `prepareShader` from `@vgpu/wgsl/prepare`. The built-in shapes require no shader loader.
- For large groups in PixiJS and Three.js, write directly into retained particles with `h.batch(key, image, count, (particle, i) => { ... })` or instance transforms with `h.instances(key, geometry, material, count, (matrix, i) => { ... })`. Write all changing particle fields each frame. The instance callback gets a scratch matrix reset to identity for each index.

**Surface lifetime.** The browser host drives one game clock. `yield* handle.resize([width, height])` updates the logical `h.size` for subsequent views without changing the game. `Pixi.configure`, `Three.configure` and `Vgpu.configure` accept `pixelRatio` (default 1), `background`, `antialias` and a synchronous `beforeRender` hook. The hook receives `(stage, renderer)` in PixiJS, `(scene, camera, renderer)` per panel in Three.js or `(gpu, surface)` in vgpu. Native references can change on remount or recovery. Keep them out of game state.

WebGL and WebGPU startup failures use `Renderer.Unavailable` from `arcadekit/browser`. During context or device loss the game continues ticking and presentation pauses. WebGL rebuilds the visible tree on restoration. The vgpu adapter requests a new WebGPU device, then rebuilds pipelines and reuploads active images from their asset leases. For another backend, `Renderer.define({ draw, open })` combines a drawing vocabulary with a scoped device implementing `resize` and `present`.

Run `pnpm run test:renderers` with Playwright Chromium, `/usr/bin/chromium` or a binary selected by `CHROMIUM_PATH`. The browser checks movement, cleared pixels, object reuse, resize, five forced losses per renderer and same-canvas remounts.

PixiJS 8.23's bitmap font declarations and vgpu 0.6's optional depth declarations conflict with `exactOptionalPropertyTypes`. The wgpu-matrix declarations also contain extensionless ESM imports. This checkout applies `skipLibCheck` to the PixiJS and vgpu workspaces and their fixtures. Projects encountering those dependency errors can use the same workaround.
