---
"@arcadekit/three": minor
---

`Three.layerRenderer` and `Three.layerWebGL` give the renderer's WebGL context back to the page when their scope closes: after `dispose()`, they call `forceContextLoss()`, when the renderer has it. A page has only a few contexts, so it can now start run after run. `Three.RendererLike` takes `forceContextLoss` as an optional member, so a renderer without it, such as a `WebGPURenderer` or a test's, works as before. "Drawing with Three.js" shows a renderer of the game's own that wraps Three.js's, to draw the frame through post-processing passes or to hold it still while a menu is open.
