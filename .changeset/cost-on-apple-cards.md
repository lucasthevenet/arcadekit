---
"arcadekit": patch
"@arcadekit/vgpu": patch
"@arcadekit/gpu": patch
---

`gpuCost` works in Safari and on Apple cards.

- `Pixi` and `Three` measure it in every browser with WebGL 2. In Safari, in Firefox and on phones it was undefined, so `Quality.adaptive` never heard of a slow card there. Those browsers have no timer, so the number can be about 5 ms too high.
- `Vgpu` and `@arcadekit/gpu` no longer ask an Apple card for timestamps, which can come before the work is done. A compute pass that took 139 ms could read as 0.1 ms, and so could a slow shader.
