---
title: "Quality and visibility"
topics: [quality]
---

```ts
import { Quality } from "arcadekit/quality"
import { Canvas } from "arcadekit/browser"

const quality = Quality.adaptive({ budgetMs: 16.67, window: 30 })

const RinkView = Canvas.configure({ resolution: quality.resolution }).scene(RinkLogic).make({
  size: [320, 180],
  view: h => {
    quality.sample(h.cost)
    return h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72" })
  }
})
```

The view draws the rink of [A first scene](/guides/scene/#draw-the-same-scene). Give each surface a controller of its own.

The controller averages the cost of `window` draws. An average above the budget lowers the scale, and sustained headroom raises it. `Canvas`, `Pixi`, `Three` and `Vgpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed, or let the panel [fill its element](/guides/renderers/#fill-the-window), where the page decides it. Camera and simulation coordinates remain logical, and an active crossfade goes on at the new resolution. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a view.

## Where the cost comes from

`h.cost` is how long the previous draw of this surface took, in milliseconds. The host reads the clock before it runs the view and again once the renderer has been handed the result.

- **It is time on the processor.** A GPU renderer only hands over its commands in that time, and the graphics card draws later. A heavy shader can miss every frame while `h.cost` stays low. Measure the card yourself then, for example with `queue.onSubmittedWorkDone()` in WebGPU, and pass that number to `sample` instead.
- **Zero means that nothing was drawn.** A view also runs once per commit to say which children it places, and it draws nothing then. `h.cost` is zero in that run and before the first draw. `sample` skips a zero, so a view can pass `h.cost` on without looking at it. A draw always costs more than zero, even when the browser's clock is too coarse to measure it.

For the same reason, keep other things that count frames out of the view. [A view also runs without drawing](/guides/scene/#a-view-also-runs-without-drawing) says where they belong.

## Choose a renderer and cull

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail. `Visibility.visible(camera2D, bounds)` tests the visible rectangle. Reuse `Visibility.frustum(camera3D)` to reject off-screen boxes and spheres for one frame.

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resolution tests and `pnpm run bench:quality` for a million sphere tests.
