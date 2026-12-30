---
"arcadekit": minor
"@arcadekit/gpu": minor
---

`@arcadekit/gpu` is the only renderer for WebGPU. The package `@arcadekit/vgpu` is gone, and with it `Vgpu`.

A game that draws with the nodes of `Draw2D` changes where the program provides the layer:

```ts
// Was: import { Vgpu } from "@arcadekit/vgpu"
import { Gpu } from "@arcadekit/gpu"

Browser.run(page, element).pipe(Effect.provide(Gpu.layer), Effect.scoped)
```

1. Run `pnpm add @arcadekit/gpu` and `pnpm remove @arcadekit/vgpu vgpu @vgpu/wgsl`.
2. Replace `Vgpu.layer` with `Gpu.layer`, and `Vgpu.configure` with `Gpu.configure`.
3. Replace what you drew by hand. [Migration](https://arcadekit.dev/guides/migration/#from-vgpu-to-gpu) lists each old name beside its replacement.

**Render passes of your own have no replacement.** `@arcadekit/gpu` makes all passes itself, from the things, rows and paints that a picture declares. It has no storage textures, no 3D textures and no choice of the pixel format or the color space.

`Gpu` gains what only `Vgpu` had:

- `Gpu.configure({ background: "transparent" })` shows what is behind the canvas, such as the page. `Gpu` can then draw the plane over a world of `Three.layer`.
- The `gpuCost` of `Browser.screen` says how long the graphics card took.
