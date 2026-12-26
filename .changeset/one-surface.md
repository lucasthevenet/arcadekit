---
"arcadekit": minor
"@arcadekit/gpu": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": patch
---

`Browser.surface` shows everything that the nodes of a page draw, flat with `Draw2D` and in space with `Draw3D` or `Gpu`:

```ts
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.Box.add("Crate", { color: 0xeb796f })
    yield* Draw2D.Text.add("Score", { x: 16, y: 36, value: "120", font: "bold 24px sans-serif", fill: "white" })
  })
}) {}

Browser.run(Browser.surface(Page, { size: "fill", label: "Harbour" }), element).pipe(
  Effect.provide(Layer.merge(Three.layer, Canvas.layer)), Effect.scoped
)
```

The plane always lies over what is in space, without a `Draw2D.layer`. `Gpu.layer` draws both on one canvas. Three.js for the world and `Canvas.layer` or `Pixi.layer` for the plane have a canvas each, which opens at the first drawing that needs it, so a menu can be there long before the world.

On the page a surface is one element with its canvases inside. The element has the label, the focus and the size. Style it with the selector `[data-arcadekit-surface]`. With a fixed `size`, limit its `width` in CSS and the height follows. A `max-height` alone squeezes the picture.

`crossfadeMs` follows the node that draws the back of the picture, and blends when that is another one.

- **PixiJS has no background unless you set one.** It was black before. Set `Pixi.configure({ background: 0 })` to keep that.
- **A renderer of your own** sets `opaque` on its service when its canvas always has a background. If it draws the plane over a world of another renderer, the page then stops with an error, because the world would be hidden.
