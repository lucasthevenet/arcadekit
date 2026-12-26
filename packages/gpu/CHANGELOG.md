# @arcadekit/gpu

## 1.0.0-alpha.3

### Minor Changes

- a01f86a: `Draw2D.item({ visible, opacity })` hides a node with all below it, or lets what is behind them through. The opacities of nodes in each other multiply.
  
  `Draw2D.Rect` takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. `h.rect` of `Canvas.paint`, `Pixi.paint` and `Vgpu.paint` does too.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw both, and `clip`, which cuts shapes to a box. What one `fade` lets through, another one around it lets through more of. PixiJS and vgpu used the last one alone.
- ba296a3: `Browser.surface` shows everything that the nodes of a page draw, flat with `Draw2D` and in space with `Draw3D` or `Gpu`:
  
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
- a664e71: Draw a world with WebGPU and no other rendering library, with the new package `@arcadekit/gpu`. A game says what there is, who looks at it and what it looks like:
  
  ```ts
  import { Gpu } from "@arcadekit/gpu"
  
  const world = Gpu.given({
    camera: Gpu.eye(),
    sun: Gpu.eye({ size: [2048, 2048] }),
    crates: Gpu.list({ at: "vec3f", turn: "angle", color: "color" })
  })
  const crates = Gpu.thing({
    each: world.crates,
    shape: Gpu.box(),
    color: ({ each, at, normal }) => Gpu.wgsl`
      let facing = max(dot(${normal}, ${world.sun.toward}(${at})), 0.);
      return ${each.color} * (.15 + facing * ${world.sun.lit}(${at}, ${normal}));`
  })
  const picture = Gpu.picture({ given: world, sees: { camera: [crates], sun: [crates] }, show: Gpu.glow(world.camera) })
  ```
  
  The nodes of a page say what there is now. `Gpu.show` puts a loaded picture on the canvas, `Gpu.row` gives a list a row where its node is, `Gpu.particles` emits sparks and smoke from it, and `Gpu.look` lets an eye look from its node. `Gpu.layer` draws the nodes of `Draw2D` too, on their own or over a world on the same canvas. For thousands of equal things, `Gpu.show` takes the whole list.
  
  No list has a size to declare: memory grows and goes back with what the game has. The renderer sends only what changed, leaves out what nobody sees, and paints nothing when nothing has changed. A field that does not exist is a type error in the shader, and a shader that the browser refuses fails in `Gpu.load` with the line in your file.
  
  A shader can also ask an eye how far away something is, where it is and how far it has moved. A paint can read its own last picture. `Gpu.rows` makes rows on the graphics card, such as grass or sparks, and `Gpu.table` hands over numbers in bulk, such as bones. That is enough for soft smoke, smooth edges out of many pictures, streaks and an eye that adapts to the light.
  
  [The guide](https://arcadekit.dev/guides/gpu/) shows a whole game, shadows, lamps, images and these effects, and lists what this first version cannot do yet. `@arcadekit/vgpu` stays as it is.

### Patch Changes

- Updated dependencies [6aea66a]
- Updated dependencies [fd5785d]
- Updated dependencies [9669f63]
- Updated dependencies [1b755f4]
- Updated dependencies [19f1367]
- Updated dependencies [1b1f6c8]
- Updated dependencies [2f16042]
- Updated dependencies [a962bba]
- Updated dependencies [3b4c7fd]
- Updated dependencies [7c2eb97]
- Updated dependencies [68d1738]
- Updated dependencies [072b4fd]
- Updated dependencies [0b131b6]
- Updated dependencies [80edc72]
- Updated dependencies [919330e]
- Updated dependencies [850d0cf]
- Updated dependencies [332da2c]
- Updated dependencies [a6c4cc1]
- Updated dependencies [dce8685]
- Updated dependencies [8b5a9c6]
- Updated dependencies [2e5922c]
- Updated dependencies [1049bef]
- Updated dependencies [a01f86a]
- Updated dependencies [75ab8bb]
- Updated dependencies [919330e]
- Updated dependencies [6aea66a]
- Updated dependencies [9ae07ac]
- Updated dependencies [50ff2a7]
- Updated dependencies [91ba7d9]
- Updated dependencies [f3fd273]
- Updated dependencies [2461a85]
- Updated dependencies [ba296a3]
- Updated dependencies [3863f2a]
- Updated dependencies [411e78a]
- Updated dependencies [a09ab48]
- Updated dependencies [3cbe0de]
- Updated dependencies [c8f6c6c]
- Updated dependencies [7e4151b]
- Updated dependencies [4c9be0c]
- Updated dependencies [ef98062]
- Updated dependencies [6ad1d65]
- Updated dependencies [2461a85]
- Updated dependencies [8cf3ab7]
- Updated dependencies [9ab6c54]
- Updated dependencies [59bf232]
- Updated dependencies [75ab8bb]
- Updated dependencies [b14b99a]
- Updated dependencies [6aea66a]
- Updated dependencies [6a00b80]
- Updated dependencies [a94e1f6]
  - arcadekit@1.0.0-alpha.3
