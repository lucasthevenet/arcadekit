---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

There is one way to draw a game: nodes of the page that draw themselves, shown by a `Browser.surface` or a `Browser.game`. The views that ran for a class of nodes on every frame are gone:

- `Canvas.node`, `Pixi.node`, `Three.node` and `Vgpu.node`, and the `node` of what `configure` returned. `Browser.node`, the view in HTML, stays.
- `Renderer.define`. A renderer of your own is [a Layer for `Draw2D.Renderer2D`](https://arcadekit.dev/guides/renderers/#draw-by-hand).
- `paint` of a `Story.simulate`. Paint the surface of a page with `Story.run`.

[Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of such a view to what a node does. `Vgpu.paint` has all of vgpu, with `h.frame`, `h.effect` and `h.draw`.

`Browser.run` now fails with the `Asset.LoadError` when a node draws a picture of `Node.load` that could not be loaded. Before, it stopped as if the drawing had a bug.
