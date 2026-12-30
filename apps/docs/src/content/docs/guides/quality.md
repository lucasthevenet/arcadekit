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

The controller averages the cost of `window` draws. An average above the budget lowers the scale, and sustained headroom raises it. A scale that was too much waits before it is tried again, and twice as long each time that it is too much again. So a step that saves a lot does not make the picture go back and forth. Call `quality.reset()` when a new scene costs something else, and the controller starts over. `Canvas`, `Pixi`, `Three` and `Vgpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed, or let the surface [fill its element](/guides/renderers/#fill-the-window), where the page decides it. Camera and simulation coordinates remain logical, and an active crossfade goes on at the new resolution. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a renderer.

## Where the cost comes from

`cost` is the time a draw of this surface took on the processor, and `gpuCost` is the time one took on the graphics card. Both are in milliseconds. The processor and the card work at the same time, so the slower of the two limits the frame rate. Pass the larger number to `sample`, and a game that is limited by its shaders lowers its resolution too.

- **`cost` belongs to the previous draw.** The host reads the clock before it asks the nodes what they draw and again once the renderer has been handed the result. A GPU renderer only hands over its commands in that time. A heavy shader can miss every frame while `cost` stays low.
- **`gpuCost` belongs to a draw a few frames back.** The card reports when it has finished, and the adapter times one draw at a time. The number stays the same until the next one is in. What other canvases draw is not in it, even when they share a device.
- **`gpuCost` is undefined where the card cannot be measured.** A canvas from `Canvas` never has it. It is also undefined before the first result and after the device is lost. With `?? 0`, `cost` decides alone then.
- **Zero means that nothing was drawn.** Before the first draw, and when a test paints, `cost` is zero and `gpuCost` is undefined. `sample` skips a zero. A draw always costs more than zero, even when the browser's clock is too coarse to measure it.

`Vgpu` counts the canvas and every [`h.frame`](/guides/renderers/#run-compute-and-offscreen-passes-in-vgpu), with its compute passes. What you submit yourself in `beforeRender` is not in the number. The adapter asks for the WebGPU feature `timestamp-query` where the card has it. Without that feature, and on every Apple card, it waits for `queue.onSubmittedWorkDone()`. On an Apple card a timestamp can come before the work ahead of it is done. The signal is coarser, and in a busy browser the time of one canvas can land on the one drawn before it.

`Pixi` and `Three` use the WebGL extension `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop offer. In Safari, in Firefox and on phones they look every few milliseconds whether the card is done with a draw. There `gpuCost` can be about 5 ms too high, and what other canvases draw can be in it.

WebGL runs one timer at once. While a `TIME_ELAPSED_EXT` query of your own is open, `Pixi` and `Three` do not time the draw. Do not start one in their `beforeRender`, which runs while the adapter's own query is open.

A controller is the exception to the rule that [a follower only reads](/guides/first-node/#a-follower-only-reads). It changes how sharp the picture is and never the game.

## Choose a renderer and cull

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail.

Shapes with a known size are [left out by themselves](/guides/out-of-view/) while no camera shows them, and `Draw2D.reach` does it for the rest of a node. In a list that you paint by hand you leave them out yourself. `camera.visible` of a [`Draw2D.Camera`](/guides/camera/#ask-the-camera) is the box to test shapes against, and `camera.frustum` of a `Draw3D.Camera` tests balls and boxes. Ask for them once in a frame:

```ts
import { Draw2D } from "arcadekit/browser"
import { Bounds2 } from "arcadekit/math"

interface Star { readonly x: number; readonly y: number; readonly box: Bounds2.Bounds2 }

/** Only the stars that the camera sees. */
export const inSight = (camera: typeof Draw2D.Camera.Service, stars: readonly Star[]) =>
  Effect.map(camera.visible, visible => stars.filter(({ box }) => Bounds2.intersects(visible, box)))
```

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resolution tests and `pnpm run bench:quality` for a million sphere tests.
