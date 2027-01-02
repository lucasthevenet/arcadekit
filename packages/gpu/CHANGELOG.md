# @arcadekit/gpu

## 1.0.0-alpha.3

### Minor Changes

- cf43e7a: What lies on something else at the same place no longer flickers. Give the ground nothing, its stripes `above: 1` and the stains on them `above: 2`. Every `Gpu.thing` takes it, and so do the box, sphere and plane of `Draw3D`.
  
  `@arcadekit/gpu` now keeps surfaces apart that are close to each other and far away. Walls that are 30 cm apart no longer flicker at 1000 m. A game changes nothing for that.
- a01f86a: `Draw2D.item({ visible, opacity })` hides a node with all below it, or lets what is behind them through. The opacities of nodes in each other multiply.
  
  `Draw2D.Rect` takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. `h.rect` of `Canvas.paint` and `Pixi.paint` does too.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw both, and `clip`, which cuts shapes to a box. What one `fade` lets through, another one around it lets through more of. PixiJS used the last one alone.
- dee1486: `Draw2D.item({ scale, pivot })` draws a node with all below it larger, squashed or mirrored about a point, for a squash, a pop or a flip. The game does not know of it, so a body keeps its shape. `Node2D.pose` on a page says where the node is drawn then. `Node2D.toLocal` gives a point as a node sees it, such as the end of a beam, in a game and on a page. What `Node2D.bind` or `Node3D.bind` is given can ask where its node is, so a gun can turn to its target. A control of `arcadekit/ui` takes a `scale` that keeps its room. A slider and a list follow the finger when they are mirrored, scaled or under a camera that zooms.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw `transform`, which puts shapes through a matrix.
- ba296a3: `Browser.surface` shows everything that the nodes of a page draw, flat with `Draw2D` and in space with `Draw3D` or `Gpu`:
  
  ```ts
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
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
- c1cc2ec: `@arcadekit/gpu` is the only renderer for WebGPU. The package `@arcadekit/vgpu` is gone, and with it `Vgpu`.
  
  A game that draws with the nodes of `Draw2D` changes where the program provides the layer:
  
  ```ts
  // Was: import { Vgpu } from "@arcadekit/vgpu"
  import { Gpu } from "@arcadekit/gpu"
  
  Browser.run(page, element).pipe(Effect.provide(Gpu.layer), Effect.scoped)
  ```
  
  1. Run `pnpm add @arcadekit/gpu` and `pnpm remove @arcadekit/vgpu vgpu @vgpu/wgsl`.
  2. Replace `Vgpu.layer` with `Gpu.layer`, and `Vgpu.configure` with `Gpu.configure`.
  3. Replace what you drew by hand. [Migration](https://arcadekit.dev/guides/migration/#from-vgpu-to-gpu) lists each old name beside its replacement.
  
  **Render passes of your own have no replacement.** `@arcadekit/gpu` makes all passes itself, from the things, rows and paints that a picture declares. It has no storage textures, no 3D textures and no choice of the pixel format or the color space.
  
  `Gpu` gains what only `Vgpu` had:
  
  - `Gpu.configure({ background: "transparent" })` shows what is behind the canvas, such as the page. `Gpu` can then draw the plane over a world of `Three.layer`.
  - The `gpuCost` of `Browser.screen` says how long the graphics card took.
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
  
  [The guide](https://arcadekit.dev/guides/gpu/) shows a whole game, shadows, lamps, images and these effects, and lists what this first version cannot do yet.
- 82159c3: An eye paints everything that lets light through far to near, also between things. Smoke between two panes of glass looks right from both sides, and a pane covers the spark behind it. Before, one thing came after the other as `sees` lists them.
  
  `"add"` and `"multiply"` take part too when the page gives their rows. What has no `at` stays where `sees` has it: a thing without `each`, a list without `at`, and rows of `Gpu.rows`. Everything listed before it is painted before it. A row is sorted by its `at`, so a wide mark on the ground can come out over the smoke above it. To keep things in an order of your own, such as marks on the ground, put them into lists of their own: `sees: { camera: [[tracks], [stains], smoke, panes] }`.

### Patch Changes

- 135e0e7: `Draw2D.Camera` and `Draw3D.Camera` do everything that a camera does. Add one to a node, and it follows that node with `smoothing` and an `offset`. In the plane it also keeps to its `limits`, waits for its `drag` margins, and shows all of a world with `zoom: "fit"`. It is in the same place whether the display shows 30, 60 or 144 frames per second.
  
  ```ts
  const camera = yield* Draw2D.Camera.add("Camera", { zoom: 1.5, limits: park, smoothing: "200 millis", drag: 0.2 })
  yield* Node.connect(rover.teleported, () => camera.snap)
  ```
  
  - `camera.makeCurrent` changes the camera of a picture while playing, and the one before it takes over when it is gone.
  - `camera.screenToWorld`, `camera.worldToScreen`, `camera.visible`, `camera.ray` and `camera.frustum` answer for the picture that the player saw, also at a limit.
  - `Browser.pointer` is where the pointer is on the surface of a node.
  - `Draw2D.viewport` makes a node a picture in a part of the surface, for a split screen or a small map.
  - `Mat4` has `lookAt`, `perspective` and `orthographic`.
  
  **Breaking:** `arcadekit/camera` is gone, with `Camera2D`, `Camera3D` and `Viewport`. So are `Canvas.withCamera`, `h.camera` and `Visibility`. [Migration](https://arcadekit.dev/guides/migration/#cameras) lists each old name beside its replacement.
- 191a35d: `gpuCost` works in Safari and on Apple cards.
  
  - `Pixi` and `Three` measure it in every browser with WebGL 2. In Safari, in Firefox and on phones it was undefined, so `Quality.adaptive` never heard of a slow card there. Those browsers have no timer, so the number can be about 5 ms too high.
  - `Gpu` does not ask an Apple card for timestamps, which can come before the work is done. A compute pass that took 139 ms could read as 0.1 ms, and so could a slow shader.
- Updated dependencies [2461a85]
- Updated dependencies [023c3d2]
- Updated dependencies [3338cb5]
- Updated dependencies [d5995e6]
- Updated dependencies [f8d0535]
- Updated dependencies [a820fa6]
- Updated dependencies [2f16042]
- Updated dependencies [1f9bc9f]
- Updated dependencies [f911937]
- Updated dependencies [3cc1019]
- Updated dependencies [a962bba]
- Updated dependencies [3b4c7fd]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [bde27ae]
- Updated dependencies [135e0e7]
- Updated dependencies [7c2eb97]
- Updated dependencies [68d1738]
- Updated dependencies [0e39621]
- Updated dependencies [072b4fd]
- Updated dependencies [9a27dc3]
- Updated dependencies [0b131b6]
- Updated dependencies [80edc72]
- Updated dependencies [191a35d]
- Updated dependencies [919330e]
- Updated dependencies [57fc423]
- Updated dependencies [4b82e6f]
- Updated dependencies [850d0cf]
- Updated dependencies [332da2c]
- Updated dependencies [a6c4cc1]
- Updated dependencies [73f6015]
- Updated dependencies [553039a]
- Updated dependencies [dce8685]
- Updated dependencies [9a27dc3]
- Updated dependencies [b53307d]
- Updated dependencies [8b5a9c6]
- Updated dependencies [2e5922c]
- Updated dependencies [e7871d6]
- Updated dependencies [53c0b94]
- Updated dependencies [0e39621]
- Updated dependencies [9a27dc3]
- Updated dependencies [7d78e01]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [1049bef]
- Updated dependencies [a01f86a]
- Updated dependencies [dee1486]
- Updated dependencies [38a616d]
- Updated dependencies [4954ef1]
- Updated dependencies [383fea9]
- Updated dependencies [d36ef16]
- Updated dependencies [75ab8bb]
- Updated dependencies [73f6015]
- Updated dependencies [919330e]
- Updated dependencies [6aea66a]
- Updated dependencies [9ae07ac]
- Updated dependencies [1667e95]
- Updated dependencies [fe83f91]
- Updated dependencies [f996847]
- Updated dependencies [50ff2a7]
- Updated dependencies [8eb9474]
- Updated dependencies [f664d14]
- Updated dependencies [91ba7d9]
- Updated dependencies [3138662]
- Updated dependencies [b23e9aa]
- Updated dependencies [9a27dc3]
- Updated dependencies [8ee1b7f]
- Updated dependencies [af56f2c]
- Updated dependencies [07de725]
- Updated dependencies [f3fd273]
- Updated dependencies [c3bd0dc]
- Updated dependencies [c0536f0]
- Updated dependencies [c3bd0dc]
- Updated dependencies [8fc1bc3]
- Updated dependencies [9a27dc3]
- Updated dependencies [a0c9d61]
- Updated dependencies [9a27dc3]
- Updated dependencies [ba296a3]
- Updated dependencies [f911937]
- Updated dependencies [c1cc2ec]
- Updated dependencies [fe83f91]
- Updated dependencies [e2983c9]
- Updated dependencies [39acdae]
- Updated dependencies [0e39621]
- Updated dependencies [a242b56]
- Updated dependencies [3863f2a]
- Updated dependencies [411e78a]
- Updated dependencies [a09ab48]
- Updated dependencies [e1c2b92]
- Updated dependencies [3cbe0de]
- Updated dependencies [c8f6c6c]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [dd4b80f]
- Updated dependencies [73f6015]
- Updated dependencies [e948c9b]
- Updated dependencies [f911937]
- Updated dependencies [4d3ea62]
- Updated dependencies [9a27dc3]
- Updated dependencies [c8fbcf9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [c99560e]
- Updated dependencies [f245b2f]
- Updated dependencies [fe83f91]
- Updated dependencies [0e39621]
- Updated dependencies [dbcaa8c]
- Updated dependencies [c9f6824]
- Updated dependencies [4c9be0c]
- Updated dependencies [39acdae]
- Updated dependencies [ef98062]
- Updated dependencies [6ad1d65]
- Updated dependencies [aa3e819]
- Updated dependencies [2461a85]
- Updated dependencies [8cf3ab7]
- Updated dependencies [9ab6c54]
- Updated dependencies [1e1cad9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [21ca9c4]
- Updated dependencies [6640142]
- Updated dependencies [2c6c56c]
- Updated dependencies [75ab8bb]
- Updated dependencies [b14b99a]
- Updated dependencies [7409826]
- Updated dependencies [e948c9b]
- Updated dependencies [6a00b80]
- Updated dependencies [a94e1f6]
  - arcadekit@1.0.0-alpha.3
