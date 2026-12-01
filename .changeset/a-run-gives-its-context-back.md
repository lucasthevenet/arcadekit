---
"@arcadekit/three": minor
---

`Three.layerRenderer` and `Three.layerWebGL` give the renderer's WebGL context back to the page when their scope closes: after `dispose()`, they call `forceContextLoss()`, when the renderer has it. A page has only a few contexts, so it can now start run after run. `Three.RendererLike` takes `forceContextLoss` as an optional member, so a renderer without it, such as a `WebGPURenderer` or a test's, works as before.

Both layers take `draw`, which makes what draws each frame in place of the renderer's `render`, such as post-processing passes, from the renderer, once. It is a `Three.Draw`: its `render` draws a frame, its `setSize` is told the canvas's size and pixel ratio each time the layer fits the renderer to it, and its `dispose` is called before the renderer is disposed of.

`Three.Scene` has `hold`, which a frame system sets from the game's state, such as a lesson open over the game. While it is set, `Three.Render` renders nothing and the canvas keeps the last frame, until the canvas's size changes. "Drawing with Three.js" shows both.

Nothing breaks.
