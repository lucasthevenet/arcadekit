---
"arcadekit": minor
"@arcadekit/vgpu": minor
---

Read how long the graphics card needed for a draw with the `gpuCost` of `Browser.screen`, next to its `cost`.

```ts
const { cost, gpuCost } = yield* Browser.screen
quality.sample(Math.max(cost, gpuCost ?? 0))
```

`cost` is time on the processor. In a game that is limited by its shaders it stays small while frames are missed, so `Quality.adaptive` kept the resolution too high. Feed the larger of the two, and it goes down.

`Pixi`, `Three` and `Vgpu` measure it, a few frames behind. It is undefined where that is not possible: on a `Canvas`, for `Pixi` and `Three` in a browser without `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop have, and until the first result is in. `Vgpu` counts the canvas and every `h.frame`, but not what `beforeRender` submits itself.

`Vgpu` now asks for the WebGPU feature `timestamp-query` when the graphics card has it, and falls back to `queue.onSubmittedWorkDone()`. If you pass `init.adapter`, add the feature to `init.requiredFeatures` yourself.

WebGL runs one timer at once. If you open a `TIME_ELAPSED_EXT` query of your own in the `beforeRender` of `Pixi` or `Three`, open it around the whole draw instead, and the adapter leaves that draw alone.

The device of a renderer of your own can offer `gpuCost()` to do the same.
