# @arcadekit/vgpu

## 1.0.0-alpha.3

### Minor Changes

- 2e5922c: A surface can follow the size of its element. Give it `size: "fill"`, and let the page stretch it:
  
  ```ts
  const picture = Browser.surface(Yard, { size: "fill" })
  ```
  
  - The `size` of `Browser.screen` is that of the element now, in CSS pixels, and the drawing buffer has the display's own pixels. `pixelRatio` replaces the display's ratio, and `resolution` multiplies either one.
  - A resize shows no blank or stretched frame: the host draws again at the new size before the browser paints.
  - `Input.pointer(axis, { surface: true })` follows the same size, also for a pointer that rests while the canvas changes under it. It now leaves out a border and a padding of the canvas, for a fixed size as well.
  - It works with Canvas, PixiJS, Three.js and vgpu. A device of your own supports it with `resize`, and one without it fails with a `Renderer.Unavailable` that says so. The message of `Renderer.Unavailable` now ends with the reason.
  - A crossfade goes on when the resolution of the canvas changes. It used to end there.
  - `Three` rounds a drawing buffer with a fraction of a pixel to the nearest one, as the other renderers do. It used to round down.
- a01f86a: `Draw2D.item({ visible, opacity })` hides a node with all below it, or lets what is behind them through. The opacities of nodes in each other multiply.
  
  `Draw2D.Rect` takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. `h.rect` of `Canvas.paint`, `Pixi.paint` and `Vgpu.paint` does too.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw both, and `clip`, which cuts shapes to a box. What one `fade` lets through, another one around it lets through more of. PixiJS and vgpu used the last one alone.
- 2461a85: Build a game as a tree of nodes. Nodes replace scenes, and every game needs edits. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.
  
  Saves, recordings and packets from earlier versions are refused. Checkpoints use format 6, recordings use format 11 and peers speak wire version 11. Upgrade all peers together.
  
  **Nodes.** Each thing in a game owns its behavior. A node is an Effect service with its own state, children, signals and timers, and a scene is a node that adds other nodes. `yield* Match` in a car finds the match the car is in, and a game in which something is missing does not compile. `Effect.provideService` around a node gives a service to everything below it. [The guide](https://arcadekit.dev/guides/nodes/) builds a small game.
  
  ```ts
  class Car extends Node.Service<Car>()("Car", {
    make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
      const x = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const { Steer } = yield* Node.input(Drive, player)
        yield* x.update(x => x + Steer * 2)
      }))
      return { x: x.get }
    })
  }) {}
  ```
  
  `Node2D` and `Node3D` place nodes relative to the one above. `Body2D` and `Body3D` make a node a physics body or an area. An ECS world is optional: `World.add` puts one in a node, for crowds.
  
  A node that joins during a tick processes from the next tick on, whatever spawned it, and a timer counts from the tick after the one that started it. What would come out differently after a rollback fails at once: reading a member that is gone, keeping what a node offers in a state, and reading or changing the game in the callback of `Node.group`.
  
  **Games and pages.** `Node.simulation` turns the class of a root into a game, which runs the same on every machine, in a replay and in a test. The page is a tree of nodes too. It holds the menus, starts work with `Node.fork` and opens a game with `Session.add` and `Session.local`, `Session.online` or `Session.replica`. Pausing is `frozen`, and a menu that takes over the controls is a node with `Node.capture`.
  
  **Input and messages.** Everything a player does is input. Declare named actions with `Input.actions`, requests with data included. A view raises the same input as a key, with `.on("click", Pad.Boost)`. Messages are what a game announces to its page and to policies, and what the authority submits. `Message.make` replaces `Event.make`, and an `Input.choice` replaces an `Action.make` that a player sends.
  
  **Views.** `Browser.node` says how one class of nodes looks in HTML. `h.nodes` draws the nodes below, and `h.session` shows a game. Run the page with `Browser.run`, or a single game with `Browser.game`. A page reads what an online match has confirmed, so a score is never taken back, and `match.predicted` reads what the player sees.
  
  **Pictures as nodes, for the canvas, PixiJS, vgpu and Three.js.** `Node.follow(Tank, TankView)` gives each tank a node of the page that comes and goes with it and keeps its own state through a rollback. It sees the tank as `Node.Observed<typeof Tank>`, hears each signal once, moves with the display through `Node.frame`, and plays its `Node.ending` when the tank is gone. `Node.between` gives a value of the game on its way between two ticks, `Node.Reading<number>` is the type of such a value as a prop, and `Node.load` an asset for as long as the node lives. `Node2D.bind` and `Node3D.bind` put a node where its data says, for a game that has no places of its own.
  
  `Draw2D` has shapes and a camera to add, which `Canvas.layer` draws, or `Pixi.layer` from `@arcadekit/pixi` and `Vgpu.layer` from `@arcadekit/vgpu` with the same look. `Draw3D` from `@arcadekit/three` has shapes, meshes, models, lights, fog and a camera, which `Three.layer` draws. `Browser.surface(Page, { size: "fill" })` shows them, the plane over what is in space. Both have a `layer` for a picture with a camera of its own. `Canvas.paint`, `Pixi.paint`, `Vgpu.paint` and `Three.paint` are for drawing by hand. `Renderer.nodes` makes such shapes for a renderer of your own.
  
  `Pixi` takes CSS colours, a CSS `font`, text on its `"baseline"`, and any image, canvas or video of the browser. Its circles, round corners and text stay sharp when a container makes them larger. `effect` is now a peer dependency of `@arcadekit/pixi`.
  
  `Vgpu` takes CSS colors as a `fill`. With `antialias`, circles are smooth too, and the clear parts of an image no longer darken its edges.
  
  **Sessions.** Run a game without a page through `Session.run`. Host a match with `SessionHost.host`, seat members with `admit` and join with `SessionHost.join`. `Replay.run` checks, seeks and plays a recording.
  
  **Tests.** `Story.simulate` drives a game or a single node, and `Story.run` a whole page. `Inspector.mount` shows the whole tree, its worlds and its history.
  
  Remove `Scene`, `BrowserHost`, `BrowserInput`, `Game`, `Roster`, `Multiplayer`, `ServerHost`, `ClientHost`, `WorkerHost`, `Select`, `Ui` and `Presentation`, and the imports `arcadekit/client`, `arcadekit/multiplayer`, `arcadekit/worker` and `arcadekit/ui`.
- 411e78a: Emit sparks and smoke from a node of the page with `Draw2D.Particles` and `Draw3D.Particles`. They are born where the node is and stay behind in the picture while it moves on. The page steps them once per tick and draws them on their way between two.
  
  ```ts
  const smoke = yield* Draw2D.Particles.add("Smoke", {
    capacity: 300, rate: Effect.map(kart.speed, speed => speed / 4), lifetime: [20, 40], speed: [0.2, 1], size: [4, 12]
  })
  yield* Node.connect(kart.crashed, () => smoke.burst(60))
  yield* Node.ending(smoke.drain)
  ```
  
  `rate` can be bound, `burst` emits many at once, and `drain` waits until the last one is gone. A picture can replace the plain square, and `blend: "add"` lets them glow. The 2D ones look the same on a canvas, in PixiJS and in vgpu. [The guide](https://arcadekit.dev/guides/particles/) shows a kart with both.
  
  `arcadekit/particles` gains `Particles3D`, whose particles leave in a cone. For both kinds, `write` takes how far the display is between two ticks, a place can turn what is born there, and `step` takes the rate of that tick. `Three.paint` has `h.billboards` for many small squares that face the camera.
  
  A renderer of your own for `Draw2D` now needs `quads` in its vocabulary.
- c8f6c6c: There is one way to draw a game: nodes of the page that draw themselves, shown by a `Browser.surface` or a `Browser.game`. The views that ran for a class of nodes on every frame are gone:
  
  - `Canvas.node`, `Pixi.node`, `Three.node` and `Vgpu.node`, and the `node` of what `configure` returned. `Browser.node`, the view in HTML, stays.
  - `Renderer.define`. A renderer of your own is [a Layer for `Draw2D.Renderer2D`](https://arcadekit.dev/guides/renderers/#draw-by-hand).
  - `paint` of a `Story.simulate`. Paint the surface of a page with `Story.run`.
  
  [Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of such a view to what a node does. `Vgpu.paint` has all of vgpu, with `h.frame`, `h.effect` and `h.draw`.
  
  `Browser.run` now fails with the `Asset.LoadError` when a node draws a picture of `Node.load` that could not be loaded. Before, it stopped as if the drawing had a bug.
- 2461a85: `Draw3D.layer` draws a HUD, or a weapon in the hand, with its own camera, lights and depth over the world, on the same canvas:
  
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
- 9ab6c54: Read how long the graphics card needed for a draw with the `gpuCost` of `Browser.screen`, next to its `cost`.
  
  ```ts
  const { cost, gpuCost } = yield* Browser.screen
  quality.sample(Math.max(cost, gpuCost ?? 0))
  ```
  
  `cost` is time on the processor. In a game that is limited by its shaders it stays small while frames are missed, so `Quality.adaptive` kept the resolution too high. Feed the larger of the two, and it goes down.
  
  `Pixi`, `Three` and `Vgpu` measure it, a few frames behind. It is undefined where that is not possible: on a `Canvas`, for `Pixi` and `Three` in a browser without `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop have, and until the first result is in. `Vgpu` counts the canvas and every `h.frame`, but not what `beforeRender` submits itself.
  
  `Vgpu` now asks for the WebGPU feature `timestamp-query` when the graphics card has it, and falls back to `queue.onSubmittedWorkDone()`. If you pass `init.adapter`, add the feature to `init.requiredFeatures` yourself.
  
  WebGL runs one timer at once. If you open a `TIME_ELAPSED_EXT` query of your own in the `beforeRender` of `Pixi` or `Three`, open it around the whole draw instead, and the adapter leaves that draw alone.
  
  The device of a renderer of your own can offer `gpuCost()` to do the same.
- 59bf232: Run compute and offscreen passes from a node with `Vgpu.paint`, and share one device between canvases.
  
  ```ts
  const points = Vgpu.resource(gpu => V.storage(gpu, 4096))
  const image = Vgpu.resource(gpu => V.target(gpu, { size: [320, 180], depth: true }))
  const step = Vgpu.resource((gpu, use) => V.compute(gpu, stepShader, { set: { points: use(points) } }))
  const mesh = Vgpu.resource((gpu, use) => V.draw(gpu, { shader: meshShader, vertices: 6, set: { points: use(points) } }))
  
  yield* Vgpu.paint(h => Effect.map(field.wind, wind => [
    h.frame("field", ({ frame, use }) => {
      use(step).set({ wind })
      frame.computePass(pass => pass.dispatch(use(step), 64))
      frame.pass(use(image), use(mesh))
    }),
    h.effect("show", showShader, { image })
  ]))
  ```
  
  `h.frame` runs each time the panel is drawn, before the canvas. The adapter makes a `Vgpu.resource` on first use and makes it again after the device is lost. Once no node uses it, the next frame of any panel releases it.
  
  All panels of one `Vgpu.configure` now draw with one device, from the first panel until the game leaves the page. They share its resources, its uploaded images and its compiled pipelines, so a return to an earlier panel compiles nothing again. While no panel draws, the images and resources of the last one stay in GPU memory. Resources you create in `beforeRender` used to go with their panel and now live as long as that device. Move them to `Vgpu.resource` if they should go earlier.
  
  A renderer of your own receives the scope of the running game as the fourth argument of `open`. It closes after every surface of the game, so it can hold what they share.
- 2dcd4a7: Choose the pixel format, color space and alpha mode of a vgpu canvas.
  
  ```ts
  const vivid = Vgpu.configure({ format: "rgba16float", colorSpace: "display-p3" })
  const overlay = Vgpu.configure({ alphaMode: "premultiplied" })
  ```
  
  The defaults stay as they were. Images are converted to the color space and keep their colors, while fills, tints, the background and shader output are numbers in it. With `alphaMode: "premultiplied"` and no `background`, the page shows through wherever nothing is drawn.

### Patch Changes

- 4445aa9: A text that is already on screen now changes to its font when the page adds a `FontFace` that had loaded before.
- 9ae07ac: What `Draw2D` draws can lie over a world in space, on the same canvas, when one renderer draws both as `@arcadekit/gpu` does. It has places in the plane, whatever its node stands on.
  
  `Pictures` of `arcadekit/browser` has what a renderer for a graphics card needs from the browser: CSS colors as numbers, texts as pictures, and the size and state of an image.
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

## 1.0.0-alpha.2

### Patch Changes

- Updated dependencies [31fe58b]
- Updated dependencies [293f554]
  - arcadekit@1.0.0-alpha.2

## 1.0.0-alpha.1

### Major Changes

- 54ba905: Rebuild Arcadekit on Effect 4 with typed scenes, deterministic simulation and replay. Canvas ships with `arcadekit`. Install the matching version of `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` to use another renderer. Games using the 0.7 API need to migrate. Start with the [Gem Run tutorial](https://arcadekit.dev/start/).

### Patch Changes

- Updated dependencies [54ba905]
- Updated dependencies [4401044]
  - arcadekit@1.0.0-alpha.1
