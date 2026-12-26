---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

`Draw3D.layer` draws a HUD, or a weapon in the hand, with its own camera, lights and depth over the world, on the same canvas:

```ts
class Aim extends Node.Service<Aim>()("Aim", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Flat", { projection: "orthographic", height: 360 })
    yield* Draw3D.Plane.add("Cross", { scale: 6 })
  })
}) {}
```

A layer has one camera. A `RenderGraph.panel()` applies to the layers whose camera is bound to it, and `RenderGraph.surface()` to all of them together. `beforeRender` runs once for each layer, and `scene.name` is its key.

- **A canvas draws one list of shapes.** The device of a renderer of your own gets `present(shapes, foreground, time)`. Before, it got `batches`. `Renderer.Batch` and `Retained.layers` are gone. In PixiJS, the shapes of a surface are the children of the `stage` that `beforeRender` gets.
- **A page that forgets the asset store does not compile**, however deep the node is that loads something.
