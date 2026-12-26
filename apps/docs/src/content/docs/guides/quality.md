---
title: "Quality and visibility"
topics: [quality]
---

```ts
import { Quality } from "arcadekit/quality"
import { Pixi } from "@arcadekit/pixi"
import { Rink } from "./rink"

const quality = Quality.adaptive({ budgetMs: 16.67, window: 30 })

const RinkView = Pixi.configure({ resolution: quality.resolution }).node(Rink, { size: [320, 180] }, h => {
  quality.sample(Math.max(h.cost, h.gpuCost ?? 0))
  return h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x137c72 })
})
```

The view draws the rink of [A first node](/guides/first-node/#draw-the-rink). The same line works in a view of every renderer. Only a view with a `size` has `h.cost` and `h.gpuCost`. Give each canvas a controller of its own. `@arcadekit/gpu` has no such views. `Gpu.configure(Quality.adaptive())` samples each painted canvas itself.

The controller averages the cost of `window` draws. An average above the budget lowers the scale, and sustained headroom raises it. `Canvas`, `Pixi`, `Three` and `Vgpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed, or let the view [fill its element](/guides/renderers/#fill-the-window), where the page decides it. Camera and simulation coordinates remain logical, and an active crossfade goes on at the new resolution. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a view.

A node that draws itself reads the same numbers from `Browser.screen`. Sample them before each displayed frame:

```ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"

class Controller extends Node.Service<Controller>()("Controller", {
  make: () => Node.frame(() => Effect.map(Browser.screen, ({ cost, gpuCost }) =>
    quality.sample(Math.max(cost, gpuCost ?? 0))))
}) {}
```

## Where the cost comes from

`h.cost` is the time a draw of this canvas took on the processor, and `h.gpuCost` is the time one took on the graphics card. Both are in milliseconds. The processor and the card work at the same time, so the slower of the two limits the frame rate. Pass the larger number to `sample`, and a game that is limited by its shaders lowers its resolution too.

- **`h.cost` belongs to the previous draw.** The host reads the clock before it runs the view and again once the renderer has been handed the result. A GPU renderer only hands over its commands in that time. A heavy shader can miss every frame while `h.cost` stays low.
- **`h.gpuCost` belongs to a draw a few frames back.** The card reports when it has finished, and the adapter times one draw at a time. The number stays the same until the next one is in. What other canvases draw is not in it, even when they share a device.
- **`h.gpuCost` is undefined where the card cannot be measured.** A canvas from `Canvas` never has it. `Pixi` and `Three` need the WebGL extension `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop offer. It is also undefined before the first result and after the device is lost. With `?? 0`, `h.cost` decides alone then.
- **Zero means that nothing was drawn.** Before the first draw, and when a test paints the view, `h.cost` is zero and `h.gpuCost` is undefined. `sample` skips a zero. A draw always costs more than zero, even when the browser's clock is too coarse to measure it.

`Vgpu` counts the canvas and every [`h.frame`](/guides/renderers/#run-compute-and-offscreen-passes-in-vgpu), with its compute passes. What you submit yourself in `beforeRender` is not in the number. The adapter asks for the WebGPU feature `timestamp-query` where the card has it. Without that feature it waits for `queue.onSubmittedWorkDone()`. That is coarser, and in a busy browser the time of one canvas can land on the one drawn before it.

WebGL runs one timer at once. While a `TIME_ELAPSED_EXT` query of your own is open, `Pixi` and `Three` do not time the draw. Do not start one in their `beforeRender`, which runs while the adapter's own query is open.

A controller is the exception to the rule that [a view only reads](/guides/first-node/#a-view-only-reads). It changes how sharp the picture is and never the game.

## Choose a renderer and cull

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail. `Visibility.visible(camera2D, bounds)` tests the visible rectangle. Reuse `Visibility.frustum(camera3D)` to reject off-screen boxes and spheres for one frame.

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resolution tests and `pnpm run bench:quality` for a million sphere tests.
