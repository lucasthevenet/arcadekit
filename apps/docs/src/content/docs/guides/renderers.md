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

[`@arcadekit/gpu`](/guides/gpu/) needs no other library. It draws a world with WebGPU from what its nodes say there is and what that looks like, and the nodes of `Draw2D` on their own or over that world. It has no `Gpu.node`, so what this page says about views is about the others.

Use the rink from [A first node](/guides/first-node/) and draw the skater as a 2D circle or a lit 3D sphere. Each view uses its own rendering library's coordinates. Pass any of them to `Browser.game` for a page that is one game, or place it in [an HTML view](/guides/first-node/#put-html-around-the-canvas).

```ts
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { Rink } from "./rink"

const side = Pixi.node(Rink, { size: [320, 180] }, h =>
  h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x52dfc4 }))

const webgpu = Vgpu.node(Rink, { size: [320, 180] }, h =>
  h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x52dfc4 }))

const front = Three.node(Rink, { size: [320, 180] }, h => [
  h.camera("eye", { projection: "orthographic", height: 180 }),
  h.directionalLight("sun", { position: [2, 3, 5], intensity: 3 }),
  h.sphere("skater", {
    position: [h.lerp(rink => rink.x) - 160, 0, -10], scale: 16, color: 0x52dfc4, lit: true
  })
])
```

To try a view, pass `Browser.game(RinkGame, front)` to `Browser.run` with `actions: [Pad]`, as in [Draw the rink](/guides/first-node/#draw-the-rink). Swap `front` for `side` or `webgpu` to change the renderer while keeping the same controls. WebGPU requires a secure context such as localhost or HTTPS.

## Fill the window

A view with `size: "fill"` follows its element instead of having a size of its own. Let the page's CSS stretch the canvas over the window:

```css
body { margin: 0 }
canvas { position: fixed; inset: 0 }
```

`h.size` is then the size of the window now, in CSS pixels. This view keeps the whole rink in sight, as large as it fits:

```ts
const full = Pixi.node(Rink, { size: "fill" }, h => {
  const [width, height] = h.size
  const scale = Math.min(width / 320, height / 180)
  return h.container("rink", { x: (width - 320 * scale) / 2, y: (height - 180 * scale) / 2, scale },
    h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x52dfc4 }))
})
```

A Three.js camera needs no scale. It keeps its `height` and shows more of the world to the sides when the window is wider.

- **Pixels.** The drawing buffer is `h.size` times the display's pixel ratio times `resolution()`, rounded to whole pixels. Set `pixelRatio` in `configure` to use your own ratio in place of the display's, for example 1 for a slow GPU. Vgpu lowers the ratio for an element larger than the GPU's largest texture.
- **Layout.** The canvas takes the width and height of the element around it. A `width`, `height` or `aspect-ratio` in your CSS wins. In an element without a height, the canvas is twice as wide as it is high.
- **Resizing.** The host draws the newest frame again at the new size before the browser paints, so no blank or stretched frame shows. A canvas that is hidden keeps the size it had, and one that starts hidden is drawn once it shows.
- **Pointers.** `Input.pointer("x", { surface: true })` follows the same size, also when the canvas changes under a pointer that rests. It is an axis from -1 to 1, so `(x + 1) / 2 * h.size[0]` is its place in the view.
- **Other nodes.** Every view drawn on the canvas reads the same `h.size`. In a test, `story.paint(full, { size: [800, 600] })` says how large it is.

The size belongs to one machine. Keep it out of the rules of the game, which have to run the same everywhere.

`Canvas`, `Pixi`, `Three`, `Gpu` and `Vgpu` can all fill an element. With another renderer that cannot, `Browser.run` fails with a `Renderer.Unavailable` that says so.

## Draw a game of many nodes

A view with a `size` has a canvas of its own. A view without one says how one class of nodes looks on the canvas of another view. `h.nodes` draws them, one for every such node in the game.

```ts
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at)
    yield* Node.process(place.update(pose => ({ ...pose, angle: pose.angle + 0.01 })))
  })
}) {}

class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    yield* Buoy.add("Left", { at: { x: 90, y: 100 } })
    yield* Buoy.add("Right", { at: { x: 230, y: 100 } })
  })
}) {}

const BuoyView = Pixi.node(Buoy, h => [
  h.rect("mast", { x: -2, y: -30, width: 4, height: 30, fill: 0xfff4cd }),
  h.circle("float", { radius: 12, fill: 0xeb796f })
])

const BayView = Pixi.node(Bay, { size: [320, 180] }, h => [
  h.rect("water", { y: 90, width: 320, height: 90, fill: 0x2f96a0 }),
  ...h.nodes(BuoyView),
  h.text("name", "Coral Bay", { x: 12, y: 12, fontSize: 14 })
])
```

`BuoyView` draws around its own origin. PixiJS and Canvas put it where the [`Node2D` pose](/guides/nodes/#draw-it) of its node is, and Three.js uses the `Node3D` pose. With Vgpu you add `h.pose.x` and `h.pose.y` yourself. `h.nodes` takes several views and draws in tree order. What a view returns is drawn from first to last, so the water is behind the buoys and the name is in front of them. A single shape or `null` also works.

`h.session(match, view)` draws the game of a match. Every view has it, so a node of the page that holds a match can [draw it on the canvas it is on](/guides/page/#draw-the-page-and-the-match-on-one-canvas).

Make every view of one canvas with the same renderer. If you call `Pixi.configure`, use the `node` of what it returns for all of them. To combine different renderers or HTML controls, write a [`Browser` view](/guides/first-node/#put-html-around-the-canvas) and give each `h.viewport` a view with its own `size`.

**Keys and ownership.** Keys must be unique among the shapes of one view. Two nodes of one class can use the same keys. PixiJS and Three.js keep a native tree. Compatible shapes retain their native objects across frames and sibling reordering. Changing a shape's kind, removing it or freeing its node retires that object. The vgpu adapter uses a flat draw list with keyed shader bindings. A canvas holds a lease for every node it draws whose view has `assets`, and gives one back when it stops drawing that node.

What `h.nodes` draws is known by the view and the node. In `[...(night ? h.nodes(Lamps) : []), ...h.nodes(Cars)]` the cars keep their objects when the lamps come on. Create a view once, outside of other views. One with `assets` that is made while another view draws stops the page with an error, because it would load them again on every draw.

- `Pixi` draws `rect`, `circle`, `text`, `sprite` and `batch` inside containers. Name a bitmap in the options of the view, as in `Pixi.node(Car, { assets: { car: Asset.texture("/car.png") } }, view)`, and draw `h.sprite("car", h.assets.car, { frame: [0, 0, 24, 16] })`. The asset store owns the bitmap. A `fill` is a number or a CSS colour, and text takes a CSS `font`. Use `Pixi.configure({ scaleMode: "nearest" })` for pixel art. Native Pixi textures retain their own sampling and ownership.
- `Three` draws with one perspective or orthographic camera, defaulting to a perspective camera at `[0, 0, 5]`. What needs another camera goes into [a layer](#put-a-hud-or-a-weapon-over-a-3d-world). For a depth-aware effect, [bind a render graph to the camera](/guides/lighting/#outline-a-world-and-leave-the-hud-alone). Boxes, planes and spheres have unit dimensions and use unlit materials unless `lit: true`. Add ambient, directional or point lights as needed. Supply your own geometry and material to `h.mesh` or `h.instances` and dispose them after their last use.
- `Three.gltf("/car.glb")` loads a self-contained GLB or embedded glTF with the asset store. Use it in `assets` and pass `h.assets.car` to `h.model`. Instances have separate transforms and skeletons. The store releases shared geometry, materials and textures on eviction. External image and buffer URLs fail at decode. The store accounts for the encoded byte length. GPU memory and decoded model sizes are outside that estimate.
- `h.model` plays the clips of a glTF model. [Animate a model](#animate-a-model) shows how.
- [`Vgpu`](../../../../../../packages/vgpu/README.md) submits one WebGPU frame per canvas. It batches adjacent rectangles, circles and sprites sharing an image. A `fill` is a number or a CSS colour. Use `h.batch(key, image, count, write)` for explicit instance data, with `null` as the image for solid rectangles. Use `h.effect` for a prepared WGSL fragment shader, `h.draw(key, options, bindings, call)` for a custom vgpu draw, or `h.frame(key, run)` to [run passes of your own](#run-compute-and-offscreen-passes-in-vgpu) before the canvas is drawn. Prepare a shader with `prepareShader` from `@vgpu/wgsl/prepare`. The built-in shapes require no shader loader. `Vgpu.configure` takes the `format`, `colorSpace` and `alphaMode` of the canvas, for a float format, Display P3 or a canvas that shows the page behind it.
- For large groups in PixiJS and Three.js, write directly into retained particles with `h.batch(key, image, count, (particle, i) => { ... })` or instance transforms with `h.instances(key, geometry, material, count, (matrix, i) => { ... })`. Write all changing particle fields each frame. The instance callback gets a scratch matrix reset to identity for each index. For sparks and smoke, [`Draw2D.Particles` and `Draw3D.Particles`](/guides/particles/) are nodes that do this with every renderer.

**Surface lifetime.** One clock drives every surface of the page. `h.size` is the logical size of the canvas a view draws on. `Pixi.configure`, `Three.configure` and `Vgpu.configure` accept `pixelRatio` (default 1, or the display's own for a view that [fills its element](#fill-the-window)), `background`, `antialias` and a synchronous `beforeRender` hook. The hook receives `(stage, renderer)` in PixiJS, `(scene, camera, renderer)` in Three.js or `(gpu, surface)` in vgpu. In Three.js it runs once more for every layer, and `scene.name` is the key of that layer. Native references can change on remount or recovery. Keep them out of game state. The `gpu` of vgpu is the same in every view of one `Vgpu.configure`, so what a hook creates on it stays until the device is lost or the game leaves the page. Use [a resource](#run-compute-and-offscreen-passes-in-vgpu) for what should go with its canvas.

WebGL and WebGPU startup failures use `Renderer.Unavailable` from `arcadekit/browser`. During context or device loss the game continues ticking and presentation pauses. WebGL rebuilds the visible tree on restoration. The vgpu adapter requests a new WebGPU device, then rebuilds pipelines and reuploads active images from their asset leases. For another backend, `Renderer.define({ draw, nodes, open })` combines a drawing vocabulary with a scoped device and returns the `node` function that makes its views. `nodes` holds `Node2D.space` or `Node3D.space` as `space`. Its `place(key, pose, shapes)` puts the shapes of a node at its pose. Without `place`, a view does that itself with `h.pose`. `open` receives the canvas, its logical size, the length of a crossfade and the scope of the running game. The device draws each frame in `present(shapes, foreground, time)`, where `shapes` is the list of the view, from back to front. A shape that takes others inside, such as a group, takes them as `Renderer.Child<Shape>` and returns a `Renderer.Parent<Shape, C>`, where `C` is their type. A page then still knows which assets the views in the group load. What several canvases share belongs in that last scope, which closes after all of them. Give the device a `resize(size, ratio)` to support `size: "fill"`. Remember the size there and change the drawing buffer in `present`, because a new buffer is blank until something is drawn on it. `Renderer.pixelRatio(settings, ratio)` is the ratio to draw with. Give it a `gpuCost()` that returns milliseconds, or undefined while there is no result, and views read it as [`h.gpuCost`](/guides/quality/#where-the-cost-comes-from).

Run `pnpm run test:renderers` with Playwright Chromium, `/usr/bin/chromium` or a binary selected by `CHROMIUM_PATH`. The browser checks movement, cleared pixels, object reuse, a changing resolution, the time a slow shader takes, an element that changes its size, five forced losses per renderer and a second mount in the same element. For Three.js it also checks the clips of a model. For vgpu it also checks passes with depth, resources that two canvases share, and a return to a canvas that compiles nothing again.

PixiJS 8.23's bitmap font declarations and vgpu 0.6's optional depth declarations conflict with `exactOptionalPropertyTypes`. The wgpu-matrix declarations also contain extensionless ESM imports. If you encounter these dependency errors, enable `skipLibCheck` in your TypeScript configuration.

## Put a HUD or a weapon over a 3D world

`h.layer(key, ...shapes)` of `Three` draws a picture with its own camera, lights and depth over what comes before it. A weapon in the hand then never sinks into a wall, and a HUD can use a flat camera.

```ts
const Cockpit = Three.node(Rink, { size: [320, 180] }, h => {
  const x = h.lerp(rink => rink.x)
  return [
    h.camera("eye", { position: [x / 40 - 4, 0.5, 4] }),
    h.directionalLight("sun", { position: [2, 3, 5], intensity: 3 }),
    h.box("wall", { position: [0, 0.5, 2.5], scale: [8, 2, 0.1], color: 0x2f96a0, lit: true }),
    h.layer("hand",
      h.camera("near", { fov: 40 }),
      h.ambientLight("fill", { intensity: 2 }),
      h.box("torch", { position: [0.6, -0.6, 3], scale: [0.1, 0.1, 0.8], color: 0xeb796f, lit: true })),
    h.layer("hud",
      h.camera("flat", { projection: "orthographic", height: 180 }),
      h.plane("place", { position: [x - 160, -80, 0], scale: [12, 4, 1], color: 0xfff4cd }))
  ]
})
```

- **Order.** Layers lie over each other in the order of the list. What is in no layer is one picture as well, and always lies below them.
- **One camera each.** A second camera in one layer stops the page with an error. Without a camera, a layer has the default one.
- **Lights and fog.** A light reaches only its own layer, and so does `h.fog("haze", { color: 0xbcd6de, density: 0.02 })`. The `environment` of `Three.configure` is in every layer.
- **At the top level only.** Return a layer beside the other shapes of a view with a `size`. In a group, in another layer or in the view of a node that `h.nodes` places, it stops the page with an error. Put `h.nodes(...)` into the layer instead. A match drawn there by `h.session` with a view that has a `size` brings its own layers along.

Each layer is a render pass of its own, so keep to a few. Buttons and text for a screen reader belong in [HTML around the canvas](/guides/first-node/#put-html-around-the-canvas).

### Nodes that draw themselves

A page whose nodes draw themselves needs no layer for that. `Browser.surface` shows what they draw in space with `Draw3D`, and over it what they draw in the plane with `Draw2D`:

```ts
import { Layer } from "effect"
import { Draw2D } from "arcadekit/browser"
import { Draw3D } from "@arcadekit/three"

class Harbour extends Node.Service<Harbour>()("Harbour", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.Box.add("Crate", { color: 0xeb796f })
    yield* Draw2D.Text.add("Score", { x: 16, y: 36, value: "120", font: "bold 24px sans-serif", fill: "white" })
  })
}) {}

export const harbour = Browser.run(Browser.surface(Harbour, { size: "fill", label: "Harbour" }), document.body).pipe(
  Effect.provide(Layer.merge(Three.layer, Canvas.layer)), Effect.scoped
)
```

Here Three.js and Canvas have a canvas each, one over the other in one element of the page. `Pixi.layer` can draw the plane too, as long as it has no `background`. With `Gpu.layer` alone both are on [one canvas](/guides/gpu/#put-a-score-over-the-world). A canvas opens at the first drawing that needs it. A node that says `Draw2D.layer` or `Draw3D.layer` still gets a picture with a camera of its own, among the others of its kind.

A surface shows a picture at once, also one with a model that is still loading. Say what to wait for with `until`, such as `until: page => page.ready`. It is asked until it says yes once, and the renderers open meanwhile.

What a view reads from `h`, these nodes ask for by themselves:

| Ask | To know |
| --- | --- |
| `Node.between(car.speed)` | A value [between two ticks](/guides/multiplayer/#move-smoothly-between-two-ticks) |
| `Node.confirmed(flag.owner)` | What [every machine agrees on](/guides/multiplayer/) |
| `Node2D.pose`, `Node2D.poseOf(ref)` | Where this node and another one are drawn. `Node3D` has the same |
| `Browser.screen` | The size of the surface and what its last draw took |

## Animate a model

A model from `Three.gltf` brings its animations as clips. Give `h.model` the clips that make up the pose now, each with a time in seconds and a weight. This hiker walks and jumps:

```ts
import { Input, Player } from "arcadekit"
import { Scalar } from "arcadekit/math"

const Trail = Input.actions("Hike", {
  Walk: Input.axis([Input.keys("KeyA", "KeyD")]),
  Jump: Input.button([Input.key("Space")])
})
const you = Player.Id.make("0")
/** Meters the feet cover in one second of the clip, and the ticks a jump takes. */
const pace = 1.4, airborne = 42

class Hiker extends Node.Service<Hiker>()("Hiker", {
  make: Effect.fnUntraced(function*() {
    const distance = yield* Node.state(0)
    /** Ticks since the jump, or null on the ground. */
    const air = yield* Node.state<number | null>(null)
    yield* Node.connect(Node.pressed(Trail.Jump, you), () => air.update(ticks => ticks ?? 0))
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Node.input(Trail, you)
      const step = Walk * pace * (yield* Node.delta)
      yield* distance.update(x => x + step)
      yield* air.update(ticks => ticks === null || ticks >= airborne ? null : ticks + 1)
    }))
    return { distance: distance.get, air: air.get }
  })
}) {}
export const HikerGame = Node.simulation(Hiker, { input: [Trail] })

const files = { hiker: Three.gltf("/hiker.glb") }
export const HikerView = Three.node(Hiker, { size: [320, 180], assets: files }, Effect.fnUntraced(function*(h, hiker) {
  const distance = h.lerp(hiker => hiker.distance)
  const air = yield* hiker.air
  const jumped = air === null ? 0 : air + h.alpha
  // Six ticks from the walk into the jump, and six ticks back.
  const jump = Scalar.clamp(Math.min(jumped, airborne - jumped) / 6, 0, 1)
  return [
    h.camera("eye", { position: [0, 1, 5] }),
    h.model("hiker", h.assets.hiker, {
      position: [distance, 0, 0],
      clips: [
        { name: "Walk", time: distance / pace, weight: 1 - jump },
        { name: "Jump", time: jumped / 60, weight: jump, loop: false }
      ]
    })
  ]
}))
```

- **The game keeps the time.** Nothing plays on its own, so a pause, a replay and a rollback show the right pose without extra code. A time that follows the distance keeps the feet of a walk from sliding. One that counts ticks suits a jump, and `h.alpha` makes it smooth between two ticks.
- A clip starts over at its end. `loop: false` holds the last pose.
- `weight` is 1 by default. It counts for each thing a clip moves, such as the rotation of one bone. Clips that move the same thing are scaled down when they add up to more than 1. Below 1 the rest comes from the model's own pose. To fade from one jump into the next, list the clip twice with two times.
- To blend a walk into a run, show both at the same point of their stride, or the feet slide. Count the strides in the node and give each clip that count times its `duration`.
- `h.assets.hiker.animations` has the `name` and the `duration` of every clip. A name the model lacks stops the game with an error that lists the names it has.
- Clips can move morph targets too. A weight in `morphs` wins over them.
- To turn a bone yourself, such as a head that follows something, do it in `beforeRender` for every frame. Once a model has played a clip, each frame starts from its own pose.
- Once a model with a skeleton has played a clip, Three.js draws it even when the camera cannot see it, because its size changes with the pose. If there are many, leave out the ones out of view yourself with [`Visibility.frustum`](/guides/quality/).

## Run compute and offscreen passes in vgpu

A view of `@arcadekit/vgpu` draws into one pass on the canvas. For anything that has to happen before that pass, such as a simulation on the GPU or a picture with depth, return an `h.frame`. This view lets snow fall over the rink:

```ts
import * as V from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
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

const snowy = Vgpu.node(Rink, { size: [320, 180] }, h => [
  h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x52dfc4 }),
  h.frame("snow", ({ frame, use, surface }) => {
    use(picture).resize(surface.size)
    use(falling).set({ time: h.tick + h.alpha })
    frame.computePass(pass => pass.dispatch(use(falling), count / 64))
    frame.pass(use(picture), use(drawing))
  }),
  h.effect("show", show, { picture })
])
```

`Vgpu.resource(make)` describes something that lives on the GPU. Create it once, outside the view. The adapter calls `make` when a view first uses the resource, and hands the same value to every view after that.

- **Use it in a frame.** `use(picture)` in the callback of `h.frame` is the target itself. The callback also gets the open vgpu `frame`, the `gpu` and the `surface` of the canvas. It can read what the view has read, `h.tick` and `h.alpha`.
- **Bind it to a shader.** Pass the resource itself in the bindings of `h.effect` and `h.draw`, as in `{ picture }`. When you need a part of a resource, or a value that an `h.frame` has just computed, pass a function instead, as in `use => ({ picture: use(history).newest })`. It runs after every `h.frame`.
- **Build it from others.** `make` receives `use` as its second argument.

The callbacks run in the order of the view, and all of them run before the canvas is drawn. So an `h.frame` may come before or after the shapes that show its result. A callback runs each time the canvas is drawn, and never in `story.paint`. Keep what the rules of the game depend on in the state of its nodes.

**Lifetime.** An `h.frame`, `h.effect` or `h.draw` keeps every resource it has used until the view stops returning it. The adapter then releases the ones that nothing on any canvas keeps, at the end of the next frame it draws. It calls `dispose` or `destroy` on the value. For a value that has neither, such as an object with several targets, pass a function that releases it:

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

After the GPU device is lost, the adapter calls `make` again on the new one. Do not keep a value outside the callback, because it belongs to one device.

### Share one device between canvases

Every canvas of one `Vgpu.configure` draws with the same device, from the first one until the game leaves the page. A game that goes from its title to a match and back compiles each pipeline once. Two canvases on the page at the same time share the resources they both use, and an image that both draw is uploaded once.

Call `Vgpu.configure` once for a game and use what it returns for every view. Each call has a device of its own. The `clock` of vgpu counts the frames of every canvas on a device, so take the time from `h.tick` and `h.alpha`. Views of `Vgpu.node` share the device of the default settings.
