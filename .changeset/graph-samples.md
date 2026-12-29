---
"@arcadekit/three": minor
---

`RenderGraph.panel` and `RenderGraph.surface` take `samples`, so a game that draws through a graph can have smooth edges:

```ts
const world = RenderGraph.panel({ samples: 4 })
```

Without it, the picture has one sample per pixel, as before. `antialias` of `Three.configure` still smooths only what is drawn right on the canvas.
