---
"arcadekit": patch
---

A page can use `Canvas.paint`, `Pixi.paint` or `Vgpu.paint` beside a `Draw2D.viewport`. It failed with `draw.clip is not a function` when the paint was drawn first.
