---
title: "Quality and visibility"
topics: [quality]
---

```ts
import { Quality } from "arcadekit/quality"
import { Canvas } from "arcadekit/browser"

const controller = Quality.adaptive({ budgetMs: 16.67, window: 30 })
const renderer = Canvas.configure({ resolution: controller.resolution })
controller.sample(12.3)
```

Supply measured render cost in milliseconds once per frame. Higher costs lower the scale after a sample window. Sustained headroom raises it. `Canvas`, `Pixi`, `Three` and `Vgpu` multiply `pixelRatio` by the current `resolution()`. Keep the CSS size fixed, or let the panel [fill its element](/guides/renderers/#fill-the-window), where the page decides it. Camera and simulation coordinates remain logical, and an active crossfade goes on at the new resolution. `Quality.presets` exposes low, medium and high defaults for scale, antialiasing, particles and shadows. Apply those choices when configuring a view.

Yield `Quality.probe` in a browser and pass its result to `Quality.select(caps, [{ name: "Three", requires: ["webgl2"] }, { name: "Canvas", requires: ["canvas"] }])`. The first supported choice wins or the Effect fails with `Quality.Unsupported`. Device creation can still fail. `Visibility.visible(camera2D, bounds)` tests the visible rectangle. Reuse `Visibility.frustum(camera3D)` to reject off-screen boxes and spheres for one frame.

Run `pnpm run test:quality` for adaptive scaling, `pnpm run test:renderers` for GPU resolution tests and `pnpm run bench:quality` for a million sphere tests.
