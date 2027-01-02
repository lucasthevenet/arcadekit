# @arcadekit/pixi

## 1.0.0-alpha.3

### Minor Changes

- 2461a85: Build a game as a tree of nodes. Nodes replace scenes, and every game needs edits. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.
  
  Saves, recordings and packets from earlier versions are refused. Checkpoints use format 10, recordings use format 15 and peers speak wire version 25. Upgrade all peers together.
  
  **Nodes.** Each thing in a game owns its behavior. A node is an Effect service with its own state, children, signals and timers, and a scene is a node that adds other nodes. `yield* Match` in a car finds the match the car is in, and a game in which something is missing does not compile. `Effect.provideService` around a node gives a service to everything below it. [The guide](https://arcadekit.dev/guides/nodes/) builds a small game.
  
  ```ts
  class Car extends Node.Service<Car>()("Car", {
    make: Effect.gen(function*() {
      const x = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const { Steer } = yield* Input.read(Drive)
        yield* x.update(x => x + Steer * 2)
      }))
      return { x: x.get }
    })
  }) {}
  ```
  
  `Node2D` and `Node3D` place nodes relative to the one above. `Body2D` and `Body3D` make a node a physics body or an area. An ECS world is optional: `World.add` puts one in a node, for crowds.
  
  A node that joins during a tick processes from the next tick on, whatever spawned it, and a timer counts from the tick after the one that started it. What would come out differently after a rollback fails at once: reading a member that is gone, keeping what a node offers in a state, and reading or changing the game in the callback of `Node.group`.
  
  **Games and pages.** `Node.simulation` turns the class of a root into a game, which runs the same on every machine, in a replay and in a test. The page is a tree of nodes too. It holds the menus, starts work with `Node.fork` and opens a game with `Session.add`, at home or in a room. Pausing is `frozen`, and a menu that takes over the controls is a node that captures them.
  
  **Input and messages.** Everything a player does is input. Declare named actions with `Input.actions`, and what carries data as a `Message.player`. A view raises the same input as a key, with `.on("click", Pad.Boost)`. Messages are what a game announces to its page and to policies, and what the authority submits. `Message.make` replaces `Event.make`, and a `Message.player` replaces an `Action.make` that a player sends.
  
  **Views.** `Browser.node` says how one class of nodes looks in HTML. `h.nodes` draws the nodes below, and `h.session` shows a game. Run the page with `Browser.run`, or a single game with `Browser.game`. A page reads what an online match has confirmed, so a score is never taken back, and `match.predicted` reads what the player sees.
  
  **Pictures as nodes, for the canvas, PixiJS and Three.js.** `Node.follow(Tank, TankView)` gives each tank a node of the page that comes and goes with it and keeps its own state through a rollback. It sees the tank as `Node.Observed<typeof Tank>`, hears each signal once, moves with the display through `Node.frame`, and plays its `Node.ending` when the tank is gone. `Node.between` gives a value of the game on its way between two ticks, `Node.Reading<number>` is the type of such a value as a prop, and `Node.load` an asset for as long as the node lives. `Node2D.bind` and `Node3D.bind` put a node where its data says, for a game that has no places of its own.
  
  `Draw2D` has shapes and a camera to add, which `Canvas.layer` draws, or `Pixi.layer` from `@arcadekit/pixi` with the same look. `Draw3D` from `@arcadekit/three` has shapes, meshes, models, lights, fog and a camera, which `Three.layer` draws. `Browser.surface(Page, { size: "fill" })` shows them, the plane over what is in space. Both have a `layer` for a picture with a camera of its own. `Canvas.paint`, `Pixi.paint` and `Three.paint` are for drawing by hand. `Renderer.nodes` makes such shapes for a renderer of your own.
  
  `Pixi` takes CSS colours, a CSS `font`, text on its `"baseline"`, and any image, canvas or video of the browser. Its circles, round corners and text stay sharp when a container makes them larger. `effect` is now a peer dependency of `@arcadekit/pixi`.
  
  **Sessions.** Run a game without a page through `Session.run`. Host a match with `Room.open`, and let machines in with `room.admit`. `Replay.run` checks, seeks and plays a recording.
  
  **Tests.** `Story.simulate` drives a game or a single node, and `Story.run` a whole page. `DevTools.layer` from `@arcadekit/devtools` shows the whole tree, its worlds and its history.
  
  Remove `Scene`, `BrowserHost`, `BrowserInput`, `Game`, `Roster`, `Multiplayer`, `ServerHost`, `ClientHost`, `WorkerHost`, `Select`, `Ui` and `Presentation`, and the imports `arcadekit/multiplayer` and `arcadekit/worker`. `arcadekit/ui` now has `UI`, which lays out menus and controls as nodes.
- a6c4cc1: `Canvas` and `Pixi` draw the fields and the HTML of `arcadekit/ui` in the canvas, at their place among the controls, in a browser that has HTML-in-Canvas. In other browsers they lie over the canvas as before. A renderer of your own can do it with `element` in its `Draw2D.Vocabulary`.
- 2e5922c: A surface can follow the size of its element. Give it `size: "fill"`, and let the page stretch it:
  
  ```ts
  const picture = Browser.surface(Yard, { size: "fill" })
  ```
  
  - The `size` of `Browser.screen` is that of the element now, in CSS pixels, and the drawing buffer has the display's own pixels. `pixelRatio` replaces the display's ratio, and `resolution` multiplies either one.
  - A resize shows no blank or stretched frame: the host draws again at the new size before the browser paints.
  - `Input.pointer(axis)` follows the same size, also for a pointer that rests while the canvas changes under it. It now leaves out a border and a padding of the canvas, for a fixed size as well.
  - It works with Canvas, PixiJS, Three.js and `@arcadekit/gpu`. A device of your own supports it with `resize`, and one without it fails with a `Renderer.Unavailable` that says so. The message of `Renderer.Unavailable` now ends with the reason.
  - A crossfade goes on when the resolution of the canvas changes. It used to end there.
  - `Three` rounds a drawing buffer with a fraction of a pixel to the nearest one, as the other renderers do. It used to round down.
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
- 411e78a: Emit sparks and smoke from a node of the page with `Draw2D.Particles` and `Draw3D.Particles`. They are born where the node is and stay behind in the picture while it moves on. The page steps them once per tick and draws them on their way between two.
  
  ```ts
  const smoke = yield* Draw2D.Particles.add("Smoke", {
    capacity: 300, rate: Effect.map(kart.speed, speed => speed / 4), lifetime: [20, 40], speed: [0.2, 1], size: [4, 12]
  })
  yield* Node.connect(kart.crashed, () => smoke.burst(60))
  yield* Node.ending(smoke.drain)
  ```
  
  `rate` can be bound, `burst` emits many at once, and `drain` waits until the last one is gone. A picture can replace the plain square, and `blend: "add"` lets them glow. The 2D ones look the same on a canvas and in PixiJS. [The guide](https://arcadekit.dev/guides/particles/) shows a kart with both.
  
  `arcadekit/particles` gains `Particles3D`, whose particles leave in a cone. For both kinds, `write` takes how far the display is between two ticks, a place can turn what is born there, and `step` takes the rate of that tick. `Three.paint` has `h.billboards` for many small squares that face the camera.
  
  A renderer of your own for `Draw2D` now needs `quads` in its vocabulary.
- c8f6c6c: There is one way to draw a game: nodes of the page that draw themselves, shown by a `Browser.surface` or a `Browser.game`. The views that ran for a class of nodes on every frame are gone:
  
  - `Canvas.node`, `Pixi.node` and `Three.node`, and the `node` of what `configure` returned. `Browser.node`, the view in HTML, stays.
  - `Renderer.define`. A renderer of your own is [a Layer for `Draw2D.Renderer2D`](https://arcadekit.dev/guides/renderers/#draw-by-hand).
  - `paint` of a `Story.simulate`. Paint the surface of a page with `Story.run`.
  
  [Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of such a view to what a node does.
  
  `Browser.run` now fails with the `Asset.LoadError` when a node draws a picture of `Node.load` that could not be loaded. Before, it stopped as if the drawing had a bug.
- 2461a85: `Draw3D.layer` draws a HUD, or a weapon in the hand, with its own camera, lights and depth over the world, on the same canvas:
  
  ```ts
  class Aim extends Node.Service<Aim>()("Aim", {
    make: Effect.gen(function*() {
      yield* Draw3D.layer
      yield* Draw3D.Camera.add("Flat", { projection: "orthographic", height: 360 })
      yield* Draw3D.Plane.add("Cross", { scale: 6 })
    })
  }) {}
  ```
  
  A layer has one camera. A `RenderGraph.panel()` applies to the layers whose camera is bound to it, and `RenderGraph.surface()` to all of them together. `beforeRender` runs once for each layer, and `scene.name` is its key.
  
  - **A canvas draws one list of shapes.** The device of a renderer of your own gets `present(shapes, foreground, time)`. Before, it got `batches`. `Renderer.Batch` and `Retained.layers` are gone. In PixiJS, the shapes of a surface are the children of the `stage` that `beforeRender` gets.
  - **A page that forgets the asset store does not compile**, however deep the node is that loads something.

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
- c99560e: `Draw2D.shader({ name, uniforms, reach, fragment })` defines a shader of your own in GLSL, for a white flash, an outline or a dissolve. `Draw2D.Image`, `Draw2D.Sprite` and `Draw2D.AnimatedSprite` take it as `shader`, with its numbers. It looks the same with every renderer, also on a 2D canvas and with one of your own, because Arcadekit runs it on a hidden WebGL 2 canvas and gives the renderer the picture. Without WebGL 2 a sprite is drawn without its shader.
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
