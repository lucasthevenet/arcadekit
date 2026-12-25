---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

`h.layer` of Three.js draws a HUD, or a weapon in the hand, with its own camera, lights and depth over the world, on the same canvas:

```ts
const View = Three.node(Yard, { size: [640, 360] }, h => [
  h.camera("eye"),
  h.box("crate"),
  h.layer("hud", h.camera("flat", { projection: "orthographic", height: 360 }), h.plane("aim", { scale: 6 }))
])
```

A layer stands at the top level of a view with a `size`, and has one camera. A `RenderGraph.panel()` applies to the layers whose camera is bound to it, and `RenderGraph.surface()` to all of them together. `beforeRender` runs once for each layer, and `scene.name` is its key.

- **A canvas draws one list of shapes.** The device of `Renderer.define` gets `present(shapes, foreground, time)`. Before, it got `batches`. `Renderer.Batch` and `Retained.layers` are gone. In PixiJS, the shapes of a view are the children of the `stage` that `beforeRender` gets.
- **A page that forgets the asset store does not compile**, also when a view that loads assets is drawn in a group or by a view that yields. In a renderer of your own, give a group the types `Renderer.Child` and `Renderer.Parent`. A list written down as `Canvas.Node[]` no longer takes such a view, so leave its type to inference.
