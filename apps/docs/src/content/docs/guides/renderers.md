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

[`@arcadekit/gpu`](/guides/gpu/) needs no other library. It draws a world with WebGPU from what its nodes say there is and what that looks like, and the nodes of `Draw2D` on their own or over that world.

Nodes of the page say what there is to see, and a **layer** that you provide to the program draws it. Use the rink from [A first node](/guides/first-node/) and draw the skater as a 2D circle or a lit 3D sphere.

```ts
import { Effect } from "effect"
import { Input, Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Pad, Rink, RinkGame } from "./rink"

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })

class Side extends Node.Service<Side>()("Side", {
  make: (rink: Node.Observed<typeof Rink>) =>
    Draw2D.Circle.add("Skater", { x: Node.between(rink.x), y: 90, radius: 8, fill: "#52dfc4" })
}) {}

class Front extends Node.Service<Front>()("Front", {
  make: Effect.fn(function*(rink: Node.Observed<typeof Rink>) {
    yield* Draw3D.Camera.add("Eye", { projection: "orthographic", height: 180 })
    yield* Draw3D.DirectionalLight.add("Sun", { from: [2, 3, 5], intensity: 3 })
    yield* Draw3D.Sphere.add("Skater", {
      position: Effect.map(Node.between(rink.x), x => [x - 160, 0, -10]), scale: 16, color: 0x52dfc4, lit: true
    })
  })
}) {}

export const side = Browser.run(Browser.game(RinkGame, Side, { size: [320, 180] }), document.body)
  .pipe(Effect.provide([Pixi.layer, Input.layer(PadKeys)]), Effect.scoped)
export const front = Browser.run(Browser.game(RinkGame, Front, { size: [320, 180] }), document.body)
  .pipe(Effect.provide([Three.layer, Input.layer(PadKeys)]), Effect.scoped)
```

The shapes of `Draw2D` look the same with `Canvas.layer`, `Pixi.layer`, `Vgpu.layer` and `Gpu.layer`, so you can swap one for another and change no node. `Three.layer` draws those of `Draw3D`. A program without the layer its nodes need does not compile. WebGPU requires a secure context such as localhost or HTTPS.

## Fill the window

A surface with `size: "fill"` follows its element instead of having a size of its own. Let the page's CSS stretch it over the window:

```css
body { margin: 0 }
[data-arcadekit-surface] { position: fixed; inset: 0 }
```

`Browser.screen` then has the size of the window now, in CSS pixels. This camera keeps the whole rink in sight, as large as it fits:

```ts
class Full extends Node.Service<Full>()("Full", {
  make: Effect.fn(function*(rink: Node.Observed<typeof Rink>) {
    const zoom = Effect.map(Browser.screen, ({ size: [width, height] }) => Math.min(width / 320, height / 180))
    yield* Draw2D.Camera.add("Camera", { zoom })
    const x = Effect.map(Node.between(rink.x), x => x - 160)
    yield* Draw2D.Circle.add("Skater", { x, y: 0, radius: 8, fill: "#52dfc4" })
  })
}) {}
const full = Browser.game(RinkGame, Full, { size: "fill" })
```

A Three.js camera needs no zoom. It keeps its `height` and shows more of the world to the sides when the window is wider.

- **Pixels.** The drawing buffer is that size times the display's pixel ratio times `resolution()`, rounded to whole pixels. Set `pixelRatio` in `configure` to use your own ratio in place of the display's, for example 1 for a slow GPU. Vgpu lowers the ratio for an element larger than the GPU's largest texture.
- **Layout.** The surface takes the width and height of the element around it. A `width`, `height` or `aspect-ratio` in your CSS wins. In an element without a height, it is twice as wide as it is high.
- **Resizing.** The host draws the newest frame again at the new size before the browser paints, so no blank or stretched frame shows. A surface that is hidden keeps the size it had, and one that starts hidden is drawn once it shows.
- **Pointers.** `Input.pointer("x")` follows the same size, also when the surface changes under a pointer that rests. It is an axis from -1 to 1. `Browser.pointer` is the same place in units of the surface, for [asking a camera](/guides/camera/#ask-the-camera).
- **Tests.** `story.paint(full, { size: [800, 600] })` says how large it is.

The size belongs to one machine. Keep it out of the rules of the game, which have to run the same everywhere.

`Canvas`, `Pixi`, `Three`, `Gpu` and `Vgpu` can all fill an element. With another renderer that cannot, `Browser.run` fails with a `Renderer.Unavailable` that says so.

## Draw a game of many nodes

`Node.follow` adds a node of the page for every game node of a class, and ends it with that one.

```ts
import { Node2D } from "arcadekit"

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at)
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(pose => ({ ...pose, angle: pose.angle + 0.6 * dt }))))
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.gen(function*() {
    yield* Buoy.add("Left", { at: { x: 90, y: 100 } })
    yield* Buoy.add("Right", { at: { x: 230, y: 100 } })
  })
}) {}

class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Buoy>) {
    yield* Draw2D.Rect.add("Mast", { x: -2, y: -30, width: 4, height: 30, fill: "#fff4cd" })
    yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "#eb796f" })
  })
}) {}
class BayView extends Node.Service<BayView>()("BayView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Bay>) {
    yield* Draw2D.Rect.add("Water", { x: 0, y: 90, width: 320, height: 90, fill: "#2f96a0" })
    yield* Node.follow(Buoy, BuoyView)
    yield* Draw2D.Text.add("Name", { x: 12, y: 26, value: "Coral Bay", font: "14px sans-serif", fill: "white" })
  })
}) {}
```

`BuoyView` draws around its own origin, and the renderer puts it where the [`Node2D` pose](/guides/nodes/#draw-it) of its buoy is. The shapes of `Draw3D` go by the `Node3D` pose. What is added later is in front, so the water is behind the buoys and the name is in front of them. Every shape of `Draw2D` also takes `visible` and `opacity`.

`Draw2D.item({ visible, opacity })` says the same for a node with all below it. It is an Effect, as `Node2D.place` is, and its props can be bound. Give it to [`Node.box`](/guides/nodes/#put-a-part-of-a-node-into-a-box) to say it for a part of a node. The opacities of nodes in each other multiply. Each shape is faded by itself, so where two of them lie over each other both are seen. A hidden node goes on ticking, and what it draws is not asked for.

It takes a `scale` too, for a squash, a pop or a flip. `pivot` is the point that stays where it is, and it is the origin of the node by default.

```ts
class RunnerView extends Node.Service<RunnerView>()("RunnerView", {
  make: Effect.fn(function*(runner: Node.Observed<typeof Runner>) {
    const scale = Effect.map(Node.between(runner.squash), n => ({ x: 1 + n, y: 1 / (1 + n) }))
    // The feet stay on the ground.
    yield* Node.box("Picture", Draw2D.item({ scale, pivot: { x: 0, y: 16 } }),
      Draw2D.Rect.add("Body", { x: -8, y: -16, width: 16, height: 32, fill: "tomato" }))
  })
}) {}
```

- **The game never knows.** Only a page has `Draw2D.item`, so a body keeps its shape and a `Node2D` pose has no scale.
- **A flip is `{ x: -1, y: 1 }`.** Do not take it through `Node.between`, which goes from 1 to -1 by way of 0.
- **What is below the node is where you see it.** `Node2D.pose` says so, particles are born there, and what a mirrored fighter throws flies the other way. Particles keep their size, and a camera keeps its zoom.
- **A beam to a target** ends at `Node2D.toLocal(target)`, which is right in any scale. What `Node2D.bind` is given can ask that too, so a gun can turn to its target.
- **A control** takes `scale` as a prop. It grows from its middle and keeps its room.

`Draw2D.Rect` also takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. The fill ends where that line begins, so a line that lets light through shows what is behind the rectangle.

A picture takes a [shader of your own](/guides/sprites/#write-a-shader-for-a-sprite), for a flash, an outline or a dissolve. You write it once, in GLSL, and it looks the same with every renderer.

A node that draws can ask for more than what its game node offers.

| Ask | To know |
| --- | --- |
| `Node.between(car.speed)` | A value [between two ticks](/guides/multiplayer/#move-smoothly-between-two-ticks) |
| `Node.confirmed(flag.owner)` | What [every machine agrees on](/guides/multiplayer/#show-what-is-confirmed-or-predicted) |
| `Node2D.pose`, `Node2D.poseOf(ref)` | Where this node and another one are drawn. `Node3D` has the same |
| `Node2D.toLocal(point)` | A point of the picture as this node has to draw it |
| `Browser.screen` | The size of the surface and what its last draw took |

### Draw by hand

A gradient, a path or a hundred equal things need no node each. `Canvas.paint` runs before each displayed frame and returns shapes, from back to front. A single shape or `null` also works.

```ts
class Waves extends Node.Service<Waves>()("Waves", {
  make: () => Canvas.paint(h => Array.from({ length: 40 }, (_, i) =>
    h.rect(`wave ${i}`, { x: i * 8, y: 100 + 3 * Math.sin(i), width: 5, height: 1, fill: "white" })))
}) {}
```

`Pixi.paint`, `Three.paint` and `Vgpu.paint` do the same with the shapes of their library, and only the layer of that library can draw them.

- `Pixi` draws `rect`, `circle`, `text`, `sprite` and `batch` inside containers. Load a bitmap with `const car = yield* Node.load(Asset.texture("/car.png"))`, and ask `yield* car` for it in the paint. The asset store owns the bitmap. A `fill` is a number or a CSS colour, and text takes a CSS `font`. Use `Pixi.configure({ scaleMode: "nearest" })` for pixel art. Native Pixi textures retain their own sampling and ownership.
- `Three` draws with one perspective or orthographic camera, defaulting to a perspective camera at `[0, 0, 5]`. What needs another camera goes into [a layer](#put-a-hud-or-a-weapon-over-a-3d-world). For a depth-aware effect, [bind a render graph to the camera](/guides/lighting/#outline-a-world-and-leave-the-hud-alone). Boxes, planes and spheres have unit dimensions and use unlit materials unless `lit: true`. They can [show a picture](#put-a-picture-on-a-shape). Add ambient, directional or point lights as needed. Supply your own geometry and material to `Draw3D.Mesh` or `Draw3D.Instances` and dispose them after their last use.
- `Three.gltf("/car.glb")` loads a self-contained GLB or embedded glTF with the asset store. Give what `Node.load` makes of it to `Draw3D.Model`, which can also [play its clips](#animate-a-model). Instances have separate transforms and skeletons. The store releases shared geometry, materials and textures on eviction. External image and buffer URLs fail at decode. The store accounts for the encoded byte length. GPU memory and decoded model sizes are outside that estimate.
- [`Vgpu`](../../../../../../packages/vgpu/README.md) submits one WebGPU frame per canvas. It batches adjacent rectangles, circles and sprites sharing an image. A `fill` is a number or a CSS colour. Use `h.batch(key, image, count, write)` for explicit instance data, with `null` as the image for solid rectangles. Use `h.effect` for a prepared WGSL fragment shader, `h.draw(key, options, bindings, call)` for a custom vgpu draw, or `h.frame(key, run)` to [run passes of your own](#run-compute-and-offscreen-passes-in-vgpu) before the canvas is drawn. Prepare a shader with `prepareShader` from `@vgpu/wgsl/prepare`. The built-in shapes require no shader loader. `Vgpu.configure` takes the `format`, `colorSpace` and `alphaMode` of the canvas, for a float format, Display P3 or a canvas that shows the page behind it.
- For large groups in PixiJS and Three.js, write directly into retained particles with `h.batch(key, image, count, (particle, i) => { ... })` or instance transforms with `h.instances(key, geometry, material, count, (matrix, i) => { ... })`. Write all changing particle fields each frame. The instance callback gets a scratch matrix reset to identity for each index. For sparks and smoke, [`Draw2D.Particles` and `Draw3D.Particles`](/guides/particles/) are nodes that do this with every renderer.

**Keys and ownership.** PixiJS and Three.js keep a native tree. A shape that is a node keeps its native object for as long as that node lives, and a rollback does not make it again. In a paint, compatible shapes with the same key retain their objects across frames and sibling reordering. The keys only have to differ within that paint. Changing a shape's kind, removing it or freeing its node retires the object. The vgpu adapter uses a flat draw list with keyed shader bindings.

**Surface lifetime.** One clock drives every surface of the page. `Pixi.configure`, `Three.configure` and `Vgpu.configure` return the `layer` to provide in place of the default one. They accept `pixelRatio` (default 1, or the display's own for a surface that [fills its element](#fill-the-window)), `background`, `antialias` and a synchronous `beforeRender` hook. In Three.js, `antialias` does not reach what a render graph reads. Give that [`samples`](/guides/lighting/#smooth-the-edges). The hook receives `(stage, renderer)` in PixiJS, `(scene, camera, renderer)` in Three.js or `(gpu, surface)` in vgpu. In Three.js it runs once more for every layer, and `scene.name` is the key of that layer. Native references can change on remount or recovery. Keep them out of game state. The `gpu` of vgpu is the same on every canvas of one `Vgpu.configure`, so what a hook creates on it stays until the device is lost or the game leaves the page. Use [a resource](#run-compute-and-offscreen-passes-in-vgpu) for what should go with its canvas.

WebGL and WebGPU startup failures use `Renderer.Unavailable` from `arcadekit/browser`. During context or device loss the game continues ticking and presentation pauses. WebGL rebuilds the visible tree on restoration. The vgpu adapter requests a new WebGPU device, then rebuilds pipelines and reuploads active images from their asset leases.

For another backend, provide the service `Draw2D.Renderer2D` as a Layer. Its `draw` makes a shape of yours from the props of each shape. The `image` of a sprite can be a `<canvas>` that has another picture in each frame, and a sprite with a shader is one. `Pictures.changes(image)` says whether to upload it again. `clip` cuts shapes to a box, which moves and turns with what carries them, `transform` puts shapes through a `Mat3` that can always be inverted, and `fade` lets through what is behind one. Both can be in another one of their kind, so clips intersect and opacities multiply. `element` is optional. It draws an element that is in the canvas, for the [fields and the HTML](/guides/controls/#put-html-into-it) of `arcadekit/ui`. Leave it out where the browser cannot do that, and they lie over the canvas. Arcadekit puts the elements there and tells the browser where they take a pointer. Its `stage` has `Node2D.space` as `space` and puts shapes at a pose, before a camera and in a layer. Its `open` receives the canvas, its logical size, the length of a crossfade and the scope of the running game. What several canvases share belongs in that last scope, which closes after all of them. `open` returns a device, which draws each frame in `present(shapes, foreground, time)`, from back to front. Give the device a `resize(size, ratio)` to support `size: "fill"`. Remember the size there and change the drawing buffer in `present`, because a new buffer is blank until something is drawn on it. `Renderer.pixelRatio(settings, ratio)` is the ratio to draw with. Give it a `gpuCost()` that returns milliseconds, or undefined while there is no result, and nodes read it from [`Browser.screen`](/guides/quality/#where-the-cost-comes-from). `Renderer.nodes(service)` makes nodes for shapes that `Draw2D` does not have. Give its `shape` a `size`, such as `{ from: ["x", "y", "radius"], radius: ({ x, y, radius }) => Math.hypot(x, y) + radius }`, and one with plain numbers there is [left out](/guides/out-of-view/) while no camera shows it. Give it `everywhere: true` for a light, which changes the picture from anywhere. The `optics` of a camera of your own say in `sees` whether some of a circle or ball can be in its view.

Run `pnpm run test:renderers` with Playwright Chromium, `/usr/bin/chromium` or a binary selected by `CHROMIUM_PATH`. The browser checks movement, cleared pixels, object reuse, a changing resolution, the time a slow shader takes, an element that changes its size, five forced losses per renderer and a second mount in the same element. For Three.js it also checks the clips of a model. For vgpu it also checks passes with depth, resources that two canvases share, and a return to a canvas that compiles nothing again.

PixiJS 8.23's bitmap font declarations and vgpu 0.6's optional depth declarations conflict with `exactOptionalPropertyTypes`. The wgpu-matrix declarations also contain extensionless ESM imports. If you encounter these dependency errors, enable `skipLibCheck` in your TypeScript configuration.

## Put a HUD or a weapon over a 3D world

What `Draw2D` draws lies over what `Draw3D` draws, so a HUD needs nothing to be on top. A weapon in the hand is in space too. `Draw3D.layer` makes a node and those below it a picture with its own camera, lights and depth, so it never sinks into a wall.

```ts
import { Node3D } from "arcadekit"

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fn(function*({ x }: { readonly x: Node.Reading<number> }) {
    yield* Node3D.bind(Effect.map(x, x => ({ x: x / 40 - 4, y: 0.5, z: 4 })))
    yield* Draw3D.Camera.add("Camera")
  })
}) {}
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Camera", { fov: 40 })
    yield* Draw3D.AmbientLight.add("Fill", { intensity: 2 })
    yield* Draw3D.Box.add("Torch", { position: [0.6, -0.6, -2], scale: [0.1, 0.1, 0.8], color: 0xeb796f, lit: true })
  })
}) {}

class Cockpit extends Node.Service<Cockpit>()("Cockpit", {
  make: Effect.fn(function*(rink: Node.Observed<typeof Rink>) {
    const x = Node.between(rink.x)
    yield* Eye.add("Eye", { x })
    yield* Draw3D.DirectionalLight.add("Sun", { from: [2, 3, 5], intensity: 3 })
    yield* Draw3D.Box.add("Wall", { position: [0, 0.5, 2.5], scale: [8, 2, 0.1], color: 0x2f96a0, lit: true })
    yield* Hand.add("Hand")
    yield* Draw2D.Rect.add("Place", { x: Effect.map(x, x => x - 6), y: 168, width: 12, height: 4, fill: "#fff4cd" })
  })
}) {}

export const cockpit = Browser.run(Browser.game(RinkGame, Cockpit, { size: [320, 180] }), document.body)
  .pipe(Effect.provide([Three.layer, Canvas.layer, Input.layer(PadKeys)]), Effect.scoped)
```

- **Order.** Layers lie over each other in the order of the tree, and over what is in no layer. `Draw2D.layer` does the same in the plane.
- **One camera each.** A camera looks along -z from where its node is. The first one of a picture is current until [another one is chosen](/guides/camera/#choose-the-current-camera). Without a camera, a layer has the default one.
- **Lights and fog.** A light reaches only its own layer, and so does `Draw3D.Fog`. The `environment` of `Three.configure` is in every layer.
- **Place.** The node of a layer is at the origin of its picture, whatever carries it.

Each layer is a render pass of its own, so keep to a few. Buttons and text for a screen reader belong in [HTML around the canvas](/guides/first-node/#put-html-around-the-canvas).

Three.js and Canvas have a canvas each here, one over the other in one element of the page. Each opens at the first drawing that needs it. `Pixi.layer` can draw the plane too, as long as it has no `background`. With `Gpu.layer` alone both are on [one canvas](/guides/gpu/#put-a-score-over-the-world). Two renderers for the same space, such as Pixi and Canvas for the plane, stop the page with an error.

A surface shows a picture at once, also one with a model that is still loading. Say what to wait for with `until`, such as `Browser.surface(Page, { size: "fill", until: page => page.ready })`. It is asked until it says yes once, and the renderers open meanwhile.

## Put a picture on a shape

A box, sphere or plane shows a picture that you give it as `map`. `Three.texture` loads one with the asset store, for all shapes that use it:

```ts
import { Node3D } from "arcadekit"

const paving = Three.texture("/paving.png")
const rubber = Three.texture("/rubber.png")
const fence = Three.texture("/fence.png", { pixels: true })
const flat = [-Math.PI / 2, 0, 0] as const

class Belt extends Node.Service<Belt>()("Belt", {
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 0.5, z: 0 })
    const moved = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => moved.update(at => at + 1.5 * dt)))
    return { moved: moved.get }
  })
}) {}
class BeltView extends Node.Service<BeltView>()("BeltView", {
  make: Effect.fn(function*(belt: Node.Observed<typeof Belt>) {
    yield* Draw3D.Plane.add("Top", {
      map: yield* Node.load(rubber), tile: 1, scale: [6, 1, 1], rotation: flat, lit: true,
      scroll: Effect.map(Node.between(belt.moved), x => [x, 0])
    })
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
    const map = yield* Node.load(paving)
    yield* Draw3D.Plane.add("Floor", { map, tile: 2, scale: 40, rotation: flat, lit: true })
    yield* Draw3D.Box.add("Step", { map, tile: 2, position: [0, 0.25, -4], scale: [8, 0.5, 3], lit: true })
    yield* Draw3D.Plane.add("Fence", { map: yield* Node.load(fence), tile: 1, position: [0, 0.5, -8], scale: [12, 1, 1], lit: true })
    yield* Node.follow(Belt, BeltView)
  })
}) {}
```

- **`tile`** is how large one picture is, in the units of `scale`. So the floor and every side of the step have the same stones. A number is the width and keeps the proportions, and `[width, height]` sets both. Without it, one picture is stretched over each face.
- **`scroll`** is how far the picture has moved, to the right and up, in the same units. It is a distance and not a speed, so the game counts it, and the belt stops when the match does. What lies on the belt moves by the same number. Let the number grow and do not wrap it. Each face of a box has its own right, so give the top of a belt a plane.
- **`alpha`** says what clear parts do. They are cut out, so leaves and fences hide each other in any order. `alpha: "blend"` mixes half-clear parts with what is behind them, for a film on a window.
- **`pixels: true`** keeps pixel art hard. Say it once, with the picture.
- **While it loads**, a shape is not drawn. If it cannot be loaded, the page stops with the reason, unless the reference has a `fallback`.
- **A plane has one side.** To see a fence from behind too, add a second one that is turned by `Math.PI`.

The rim of a leaf can look dark if the clear pixels of the file are black. Export it so that they keep the color next to them.

`Asset.texture` loads pictures for `Draw2D` and does not fit here. A texture that you make yourself does, such as a `CanvasTexture` of three.js. It keeps your settings, and you dispose of it. Set its `wrapS` and `wrapT` to `RepeatWrapping` for `tile` and `scroll`.

## Lay a mark on the ground

Two shapes at the same place flicker, such as a stripe on a road. `above` says which one lies on top:

```ts
class Crossing extends Node.Service<Crossing>()("Crossing", {
  make: Effect.gen(function*() {
    yield* Draw3D.Plane.add("Road", { rotation: flat, scale: [8, 40, 1], color: 0x30343a })
    yield* Draw3D.Plane.add("Stripe", { rotation: flat, scale: [6, 0.5, 1], color: 0xffffff, above: 1 })
    yield* Draw3D.Plane.add("Oil", { rotation: flat, scale: [1, 1, 1], color: 0x101010, above: 2 })
  })
}) {}
```

It counts steps, from 0 to 8, and is no length. Nothing moves, and the camera can be anywhere. Give no more than a shape needs, because it also shows a little through what stands on it. A `Draw3D.Mesh`, `Instances` or `Model` has materials of your own, so set their `polygonOffset`.

What is only close together, such as a poster on a wall, flickers when it is far away. `above: 1` on the poster helps there too, and so does a larger `near` on the camera. [`@arcadekit/gpu`](/guides/gpu/) keeps such surfaces apart by itself.

## Animate a model

A model from `Three.gltf` brings its animations as clips. A [player](/guides/animation/#play-it-in-a-node) in the game says which of them play, and `Draw3D.Model` shows that pose. This hiker walks and jumps:

```ts
import { Input } from "arcadekit"
import { Animation } from "arcadekit/animation"

const Trail = Input.actions("Hike", {
  Walk: Input.axis(),
  Jump: Input.button()
})
/** Meters the feet cover in one second of the walk. */
const pace = 1.4
/** How long the clips are in the model, in ticks. */
const Hike = Animation.model({
  initial: "Walk",
  clips: { Walk: { ticks: 60, blend: 6 }, Jump: { ticks: 42, blend: 6, next: "Walk" } }
})

class Hiker extends Node.Service<Hiker>()("Hiker", {
  make: Effect.gen(function*() {
    const distance = yield* Node.state(0)
    const walk = yield* Node.state(0)
    const legs = yield* Animation.add("Legs", Hike, {
      speed: clip => clip === "Walk" ? Effect.map(walk.get, Math.abs) : 1
    })
    yield* Node.connect(Input.pressed(Trail.Jump), () => legs.play("Jump"))
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Trail)
      const step = Walk * pace * (yield* Node.delta)
      yield* walk.set(Walk)
      yield* distance.update(x => x + step)
    }))
    return { distance: distance.get, legs: legs.pose, walk: walk.get }
  })
}) {}
export const HikerGame = Node.simulation(Hiker, { input: [Trail], players: 1 })

export class HikerView extends Node.Service<HikerView>()("HikerView", {
  make: Effect.fn(function*(hiker: Node.Observed<typeof Hiker>) {
    const model = yield* Node.load(Three.gltf("/hiker.glb"))
    yield* Draw3D.Camera.add("Eye")
    yield* Draw3D.Model.add("Hiker", {
      model, position: Effect.map(Node.between(hiker.distance), x => [x, -1, -5]),
      rotation: Effect.map(hiker.walk, walk => [0, walk * Math.PI / 2, 0]),
      clips: Node.between(hiker.legs, Animation.mix)
    })
  })
}) {}
```

- **The game keeps the time.** Nothing plays on its own, so a pause, a replay and a rollback show the right pose without extra code. The speed of the walk is that of the hiker, so the feet do not slide.
- **`ticks`** is the `duration` of the clip in the model times the ticks in a second. It need not be a whole number.

`clips` is a list, so you can also make it yourself, each with a time in seconds and a weight. Do that for a clip that plays backwards, or to mix a walk and a run by the speed:

- A clip starts over at its end. `loop: false` holds the last pose.
- `weight` is 1 by default. It counts for each thing a clip moves, such as the rotation of one bone. Clips that move the same thing are scaled down when they add up to more than 1. Below 1 the rest comes from the model's own pose. To fade from one jump into the next, list the clip twice with two times, as a player does.
- To blend a walk into a run, show both at the same point of their stride, or the feet slide. Count the strides in the node and give each clip that count times its `duration`.
- What `Node.load` gives has the `name` and the `duration` of every clip in its `animations`. A name the model lacks stops the game with an error that lists the names it has.
- Clips can move morph targets too. A weight in `morphs` wins over them.
- To turn a bone yourself, such as a head that follows something, [pose the joints](#pose-the-joints-of-a-model).
- Once a model with a skeleton has played a clip, Three.js draws it even when the camera cannot see it, because its size changes with the pose. If there are many, leave out the ones out of view yourself with [`camera.frustum`](/guides/camera/#look-into-space).

## Pose the joints of a model

`Three.joints(model, clips)` gives the joints of a model in the pose of its clips, or in its own pose without any. Move some of them, and give the result to `Draw3D.Model` as `joints`, in place of `model` and `clips`. This guard walks its round and turns its head to the player. The game says how much, from 0 to 1:

```ts
import { Option } from "effect"
import { Quat, Vec3 } from "arcadekit/math"

interface GuardProps {
  readonly clips: Node.Reading<readonly Three.Clip[]>
  /** The player, seen from the feet of the guard. */
  readonly target: Node.Reading<Vec3.Vec3>
  readonly interest: Node.Reading<number>
}
export class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.fn(function*({ clips, target, interest }: GuardProps) {
    const model = yield* Node.load(Three.gltf("/guard.glb"))
    yield* Draw3D.Model.add("Body", {
      joints: Effect.map(Effect.all([model, clips, target, interest]), ([model, clips, target, interest]) => {
        if (!model) return
        const walking = Three.joints(model, clips)
        // A glTF model looks along +z, so this is from the target to the head.
        const look = Quat.lookRotation(Vec3.subtract(walking.at("Head"), target))
        if (Option.isNone(look)) return walking
        return Three.mixJoints(walking, walking.put({ Head: { rotation: look.value } }), interest)
      })
    })
  })
}) {}
```

| Call | What it does |
| --- | --- |
| `joints.at("Head")` | Where a joint is: `x`, `y`, `z` and `rotation` |
| `joints.put({ Head: { rotation }, Hips: { y: 0.8 } })` | Puts joints somewhere. What you leave out stays |
| `joints.turn({ Thumb: bend, Index: bend })` | Turns joints further, each around its own axes |
| `Three.mixJoints(from, to, t)` | The pose this far from one to another. Limbs keep their length |

- **Joints are a value.** `put` and `turn` give new joints and change nothing. Work them out anew for each frame from what the game shows, and a pause, a replay and a rollback just work. List joints that belong together in one call, because each call copies the pose.
- **Places are in the space of the model**, so a hand can go to a point on the guitar that a clip moves: ask `at("Guitar")` first. What is below a joint goes along, unless you list it too. The order of the list does not matter.
- **A rotation counts from the model's own pose.** There it is `Quat.identity` for every joint, whatever axes the file gave it. A grip that an artist turned on purpose is not turned either, so put that turn into what the hand holds.
- **`stretch`** in `put` squashes a joint along the axes of the model at rest. What is below neither moves nor changes its size.
- **Names** are those in the file, such as `mixamorig:Head`. An unknown one stops the game with an error that lists the names it has, and so does a name that several joints share.
- **To put something into a hand**, give `at("Hand.R")` to `Node3D.bind` in another node. Both nodes read the same joints, so they fit in every frame.
- `morphs` works as it does with `model`, and wins over the clips.
- Below a node that the file mirrors or scales unevenly, rotations come out wrong. Apply such a scale in the tool that made the model.
- A game never loads a model, so it cannot ask where a hand is. For a hit on a hand, give the game a body of its own.

## Run compute and offscreen passes in vgpu

`Vgpu.layer` draws into one pass on the canvas. For anything that has to happen before that pass, such as a simulation on the GPU or a picture with depth, return an `h.frame` from [`Vgpu.paint`](#draw-by-hand). This node lets snow fall over the rink:

```ts
import * as V from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"

const count = 512

const fall = prepareShader(`
  @group(0) @binding(0) var<storage, read_write> flakes: array<vec4f>;
  @group(0) @binding(1) var<uniform> time: f32;
  @compute @workgroup_size(64) fn cs_main(@builtin(global_invocation_id) id: vec3u) {
    let start = fract(sin(f32(id.x + 1) * vec3f(12.99, 78.23, 37.72)) * 4375.85);
    flakes[id.x] = vec4f(start.x, fract(start.y + (0.006 - 0.004 * start.z) * time), start.z, 1);
  }
`)
const snow = prepareShader(`
  @group(0) @binding(0) var<storage, read> flakes: array<vec4f>;
  struct Corner { @builtin(position) at: vec4f, @location(0) shade: f32 }
  @vertex fn vs_main(@builtin(vertex_index) i: u32, @builtin(instance_index) which: u32) -> Corner {
    let corners = array(vec2f(-1, -1), vec2f(1, -1), vec2f(0, 1));
    let flake = flakes[which];
    let center = flake.xy * vec2f(2, -2) + vec2f(-1, 1);
    return Corner(vec4f(center + corners[i] * (0.04 - 0.03 * flake.z), flake.z, 1), 1 - 0.6 * flake.z);
  }
  @fragment fn fs_main(corner: Corner) -> @location(0) vec4f { return vec4f(vec3f(corner.shade), 1); }
`)
const show = prepareShader(`
  @group(0) @binding(0) var picture: texture_2d<f32>;
  @fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
    return textureLoad(picture, vec2u(at.xy), 0);
  }
`)

const flakes = Vgpu.resource(gpu => V.storage(gpu, 16 * count))
const picture = Vgpu.resource(gpu => V.target(gpu, { size: [1, 1], depth: true, clearColor: [0, 0, 0, 0] }))
const falling = Vgpu.resource((gpu, use) => V.compute(gpu, fall, { set: { flakes: use(flakes) } }))
const drawing = Vgpu.resource((gpu, use) =>
  V.draw(gpu, { shader: snow, vertices: 3, instances: count, set: { flakes: use(flakes) } }))

class SnowyRink extends Node.Service<SnowyRink>()("SnowyRink", {
  make: Effect.fn(function*({ x }: Node.Observed<typeof Rink>) {
    yield* Draw2D.Circle.add("Skater", { x: Node.between(x), y: 90, radius: 8, fill: "#52dfc4" })
    yield* Vgpu.paint(Effect.fn(function*(h) {
      const time = (yield* Node.tick) + h.alpha
      return [
        h.frame("snow", ({ frame, use, surface }) => {
          use(picture).resize(surface.size)
          use(falling).set({ time })
          frame.computePass(pass => pass.dispatch(use(falling), count / 64))
          frame.pass(use(picture), use(drawing))
        }),
        h.effect("show", show, { picture })
      ]
    }))
  })
}) {}
```

Show it with `Browser.game(RinkGame, SnowyRink, { size: [320, 180] })`, and provide `Vgpu.layer`.

`Vgpu.resource(make)` describes something that lives on the GPU. Create it once, outside the node. The layer calls `make` when a paint first uses the resource, and hands the same value to every paint after that.

- **Use it in a frame.** `use(picture)` in the callback of `h.frame` is the target itself. The callback also gets the open vgpu `frame`, the `gpu` and the `surface` of the canvas. It can use what the paint has read, such as `time` above.
- **Bind it to a shader.** Pass the resource itself in the bindings of `h.effect` and `h.draw`, as in `{ picture }`. When you need a part of a resource, or a value that an `h.frame` has just computed, pass a function instead, as in `use => ({ picture: use(history).newest })`. It runs after every `h.frame`.
- **Build it from others.** `make` receives `use` as its second argument.

The callbacks run in the order of the shapes, and all of them run before the canvas is drawn. So an `h.frame` may come before or after the shapes that show its result. A callback runs each time the canvas is drawn, and never in `story.paint`. Keep what the rules of the game depend on in the state of its nodes.

**Lifetime.** An `h.frame`, `h.effect` or `h.draw` keeps every resource it has used until the paint stops returning it. The layer then releases the ones that nothing on any canvas keeps, at the end of the next frame it draws. It calls `dispose` or `destroy` on the value. For a value that has neither, such as an object with several targets, pass a function that releases it:

```ts
const history = Vgpu.resource(gpu => ({
  newest: V.target(gpu, { size: [320, 180] }),
  previous: V.target(gpu, { size: [320, 180] })
}), ({ newest, previous }) => {
  newest.color.destroy()
  previous.color.destroy()
})
```

While there is no canvas, such as in an HTML menu after a match, the resources and images of the last one stay in GPU memory. The next one can then take them over.

After the GPU device is lost, the layer calls `make` again on the new one. Do not keep a value outside the callback, because it belongs to one device.

### Share one device between canvases

Every canvas of one `Vgpu.configure` draws with the same device, from the first one until the game leaves the page. A game that goes from its title to a match and back compiles each pipeline once. Two canvases on the page at the same time share the resources they both use, and an image that both draw is uploaded once.

Call `Vgpu.configure` once for a game and provide its `layer` around the whole page. Each call has a device of its own. The `clock` of vgpu counts the frames of every canvas on a device, so take the time from `Node.tick` and `h.alpha`.
