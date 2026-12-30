---
title: "Quality and visibility"
topics: [quality]
---

```ts
import { Effect } from "effect"
import { Input, Node } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Pixi } from "@arcadekit/pixi"
import { Pad, Rink, RinkGame } from "./rink"

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })

const quality = Quality.adaptive({ budgetMs: 16.67, window: 30 })

class RinkView extends Node.Service<RinkView>()("RinkView", {
  make: Effect.fn(function*({ x }: Node.Observed<typeof Rink>) {
    yield* Node.frame(() => Effect.map(Browser.screen, ({ cost, gpuCost }) =>
      quality.sample(Math.max(cost, gpuCost ?? 0))))
    yield* Draw2D.Circle.add("Skater", { x: Node.between(x), y: 90, radius: 8, fill: "#137c72" })
  })
}) {}

export const play = (element: HTMLElement) =>
  Browser.run(Browser.game(RinkGame, RinkView, { size: [320, 180] }), element).pipe(
    Effect.provide([Pixi.configure({ resolution: quality.resolution }).layer, Input.layer(PadKeys)]), Effect.scoped
  )
```

This is the rink of [A first node](/guides/first-node/#draw-the-rink). `Browser.screen` describes the surface that the node is drawn on, whatever renderer draws it. Sample it before each displayed frame, as `Node.frame` does. Give each surface a controller of its own. `@arcadekit/gpu` samples each painted canvas itself with `Gpu.configure(Quality.adaptive())`.

The controller averages the cost of `window` draws. An average above the budget lowers the scale, and sustained headroom raises it. A scale that was too much waits before it is tried again, and twice as long each time that it is too much again. So a step that saves a lot does not make the picture go back and forth. Call `quality.reset()` when a new scene costs something else, and the controller starts over. `Canvas`, `Pixi`, `Three` and `Gpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed, or let the surface [fill its element](/guides/renderers/#fill-the-window), where the page decides it. Camera and simulation coordinates remain logical, and an active crossfade goes on at the new resolution. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a renderer.

## Where the cost comes from

`cost` is the time a draw of this surface took on the processor, and `gpuCost` is the time one took on the graphics card. Both are in milliseconds. The processor and the card work at the same time, so the slower of the two limits the frame rate. Pass the larger number to `sample`, and a game that is limited by its shaders lowers its resolution too.

- **`cost` belongs to the previous draw.** The host reads the clock before it asks the nodes what they draw and again once the renderer has been handed the result. A GPU renderer only hands over its commands in that time. A heavy shader can miss every frame while `cost` stays low.
- **`gpuCost` belongs to a draw a few frames back.** The card reports when it has finished, and the adapter times one draw at a time. The number stays the same until the next one is in. What other canvases draw is not in it, even when they share a device.
- **`gpuCost` is undefined where the card cannot be measured.** A canvas from `Canvas` never has it. It is also undefined before the first result and after the device is lost. With `?? 0`, `cost` decides alone then.
- **Zero means that nothing was drawn.** Before the first draw, and when a test paints, `cost` is zero and `gpuCost` is undefined. `sample` skips a zero. A draw always costs more than zero, even when the browser's clock is too coarse to measure it.

`Gpu` counts all that it paints for the canvas, with its shadow maps and the rows that a shader makes. A canvas on which nothing has changed is not painted, and keeps its last number. So does one where only `Draw2D` has changed over a world. The renderer asks for the WebGPU feature `timestamp-query` where the card has it. Without that feature, and on every Apple card, it waits for `queue.onSubmittedWorkDone()`. On an Apple card a timestamp can come before the work ahead of it is done. The signal is coarser, and in a busy browser the time of one canvas can land on the one drawn before it.

`Pixi` and `Three` use the WebGL extension `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop offer. In Safari, in Firefox and on phones they look every few milliseconds whether the card is done with a draw. There `gpuCost` can be about 5 ms too high, and what other canvases draw can be in it. While draws wait for each other, it is the average of the last few, because the page can hear late that one is done.

WebGL runs one timer at once. While a `TIME_ELAPSED_EXT` query of your own is open, `Pixi` and `Three` do not time the draw. Do not start one in their `beforeRender`, which runs while the adapter's own query is open.

A controller is the exception to the rule that [a follower only reads](/guides/first-node/#a-follower-only-reads). It changes how sharp the picture is and never the game.

## Choose a renderer

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail.

## Draw only what is in view

A node that no camera shows is not asked what it draws. You write nothing for that. The library knows how large the circles, rectangles, pictures and sprites of `Draw2D` are, and the shapes, meshes and models of `Draw3D`. It draws what is out of view once, so nothing has to be made when a camera cuts to it. In space, a shape stays while its shadow falls into the picture. The game itself never notices.

Some things have no size to go by, and a node with one of them is asked in each frame:

- `Draw2D.Text`, particles, and what `paint` draws by hand
- `Draw3D.Instances`, lights, a mesh whose points change, and a model with `joints`, `morphs` or clips that add to its pose

Say in which box such a node stays, as it is seen from the node. The box counts for everything below the node too.

```ts
import { Bounds2, Vec2 } from "arcadekit/math"

export class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
  make: Effect.gen(function*() {
    yield* Draw2D.bounds(Bounds2.make(Vec2.make(-40, -30), Vec2.make(40, 16)))
    yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 16, fill: "tomato" })
    yield* Draw2D.Text.add("Name", { value: "Slime", x: -20, y: -20, font: "12px sans-serif", fill: "white" })
  })
}) {}
```

- **Bounds are also the fastest.** Without them, a size that is bound to the game has to be asked for before it can be tested. In a crowd whose health bars change, only bounds save much. While all of it is in view, asking for such sizes makes its drawing about a tenth slower.
- **Make the box large enough.** What gets out of it disappears with the rest as soon as the box is out of view.
- **`"everywhere"` turns it off** for a node and all below it. Use it when a picture of your own shows the scene from another place, such as a mirror that you draw in `beforeRender`. It is also for what throws a shadow from a light that you add there, because nobody else knows of that light. A light that a node paints, or that is in a glTF model, is known.

### Know what is on the screen

`Draw2D.onScreen` tells a node of the page whether some of a box is in view. `now` says it, and `entered` and `left` are signals. `Draw3D` has the same.

```ts
export class TorchView extends Node.Service<TorchView>()("TorchView", {
  make: Effect.gen(function*() {
    const screen = yield* Draw2D.onScreen(Bounds2.make(Vec2.make(-40, -90), Vec2.make(40, 10)))
    yield* Node.active(screen.now)
    yield* Draw2D.Particles.add("Sparks", {
      capacity: 60, rate: 1, lifetime: [20, 50], speed: [1, 3], size: [3, 0], colors: [0xffaa33]
    })
  })
}) {}
```

The sparks of this torch rest while nobody sees them, and go on from there. Particles and animations of the page do not rest on their own, because only you know whether anybody would notice.

A game has no `onScreen`, because each player looks at something else. Let its nodes [rest until a player comes near](/guides/time-scale/#rest-until-a-player-comes-near).

### Draw a simple model far away

`Draw3D.range` draws a node only between two distances from the camera. Give a detailed model and a simple one ranges that meet:

```ts
import { Draw3D, Three } from "@arcadekit/three"

export class TreeView extends Node.Service<TreeView>()("TreeView", {
  make: Effect.gen(function*() {
    const near = yield* Node.load(Three.gltf("/tree.glb"))
    const far = yield* Node.load(Three.gltf("/tree-far.glb"))
    yield* Node.box("Near", Draw3D.range({ to: 40 }), Draw3D.Model.add("Tree", { model: near }))
    yield* Node.box("Far", Draw3D.range({ from: 40, to: 400 }), Draw3D.Model.add("Tree", { model: far }))
  })
}) {}
```

Both models are loaded from the start, so nothing has to be made when they change places. Beyond 400 no tree is drawn. The distance goes from the camera to the node.

### Test shapes yourself

A node that draws many things by hand can leave some out. `camera.visible` of a [`Draw2D.Camera`](/guides/camera/#ask-the-camera) is the box to test them against, and `camera.frustum` of a `Draw3D.Camera` tests balls and boxes. Ask for them once in a frame:

```ts
interface Star { readonly x: number; readonly y: number; readonly box: Bounds2.Bounds2 }

/** Only the stars that the camera sees. */
export const inSight = (camera: typeof Draw2D.Camera.Service, stars: readonly Star[]) =>
  Effect.map(camera.visible, visible => stars.filter(({ box }) => Bounds2.intersects(visible, box)))
```

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resolution tests and `pnpm run bench:quality` for a million sphere tests.
