# arcadekit

## 1.0.0-alpha.3

### Minor Changes

- 6aea66a: A room is told what a page wants to play. `Session.Transport` passes `game` and `props` to `join`, next to `seats`: the name of the game, and its props as JSON, encoded with their schema. A server can open the right match for its first player without a room name that carries the choice.
  
  ```ts
  join: (room, { game, props }) => Effect.gen(function*() {
    const connection = yield* connect(room)
    yield* connection.send(JSON.stringify({ game, props }))
    return { connection, member: yield* connection.receive }
  })
  ```
  
  Both come from a client, so the server must validate them. Once a match runs, the props of its host are the props of every machine in it. A transport that needs neither field can ignore them.
  
  If the props have no JSON form, the page does not join, and `reason` on the link says why.
  
  `Session.Asked` is the type of these options.
- fd5785d: A bus of `Audio.Settings` now takes effects as data: `lowpass`, `compressor`, `reverb` and `sends`. Sends let several buses share one reverb. Without them a bus behaves as before.
  
  `Audio.bus(name).lowpass(hertz, ms)` fades the filter, for example to muffle music behind a pause menu, and `Audio.bus(name).send(to, gain, ms)` fades a send. Run `Audio.bus(name).prepare` to load the impulse response of a reverb, which is silent until then.
  
  A driver of your own for `Audio.make` now needs `effects`, `lowpass`, `send` and `impulse`. The trace of `Audio.silent` has the new events `Effects`, `Lowpass`, `Send` and `Impulse`.
- 1b755f4: A voice can change while it plays. `voice.rate(value, ms)` glides its speed and pitch, for example for an engine, and `voice.lowpass(hertz, ms)` glides a low-pass filter of its own. A stream changes its speed at once and keeps its pitch. The new option `lowpass` starts a sound muffled. A voice that uses none of them has the same graph as before.
  
  Two fixes: the option `rate` works for a stream, where it did nothing before. A loop stays in step with others when a bus filter or a position joins it.
  
  A driver of your own for `Audio.make` now needs `rate` and `lowpass` on each channel. The options of a channel can have `lowpass`, the cutoff to start with. The trace of `Audio.silent` has the new events `Rate` and `Filter`.
- 19f1367: `Audio.playTogether` starts several clips on the same sample, such as the layers of adaptive music. It loads and decodes all of them first and yields one voice for each.
  
  All of them start or none does. The call fails with reason `"suspended"` while the device is locked, with the load error when one clip is missing, and with reason `"limit"` when the voice limits have no room for the whole group. It then stops no other voice.
  
  A driver of your own for `Audio.make` now needs `nextStart`, a time on its clock that sounds started right now can still meet. `Channel.start` receives that time as its second argument. In the trace of `Audio.silent`, the `Play` events of a group share the same `at`.
- 1b1f6c8: `WebAudio.unlockOn` now yields an effect that waits until a gesture has unlocked the device. Fork it in the same scope to start title music as soon as the browser allows sound. It completes at once when the device already runs, and never completes if the scope closes first.
  
  A tap on a touch screen now unlocks audio. The browser can leave the attempt made on `pointerdown` pending forever, and `unlockOn` used to ignore the `click` that followed. Every gesture now tries again until one succeeds.
- 2f16042: A node that draws can blend any value between two ticks, not only one number. `Node.between(value, mix)` gives `mix` the value the last tick showed, the value now and how far the display is between them, and returns what `mix` returns.
  
  ```ts
  import { Quat, Vec3 } from "arcadekit/math"
  
  class DroneView extends Node.Service<DroneView>()("DroneView", {
    make: Effect.fnUntraced(function*(drone: Node.Observed<typeof Drone>) {
      // A rotation turns the short way round.
      const rotation = Node.between(drone.facing, Quat.slerp), at = Node.between(drone.at, Vec3.lerp)
      yield* Node3D.bind(Effect.map(Effect.all({ at, rotation }), ({ at, rotation }) => ({ ...at, rotation })))
      yield* Draw3D.Box.add("Body", {})
    })
  }) {}
  ```
  
  `mix` sees both values, so it can also return `now` when a thing was put somewhere else.
- 3b4c7fd: `Node.box(name, own, inside)` puts a part of a node into a box, such as shapes that move or fade together, without a class for it. `own` says what the box is, with `Node2D.place` or `Draw2D.item`, and `inside` adds what goes into it. State, handlers, timers and `Node.free` in there are still those of the node that writes it.
- 072b4fd: Hear the contacts of a world with `Node.connect(world.heard(Physics2D.Contact), ...)`, or `Physics3D.Contact`, in the node that holds it. A body that is a node has the signals `entered` and `exited` instead. Remove the solver's `events` option and the implicit world event handlers.
- 0b131b6: `arcadekit/ui` has controls: nodes of a page that are laid out and draw themselves with any 2D renderer. `UI.Label`, `UI.ProgressBar` and `UI.TextureRect` show something, `UI.Button` and `UI.Slider` are used, `UI.column`, `UI.row`, `UI.grid` and `UI.stack` arrange what is below a node, `UI.Column` and the others do so for a part of a node, and `UI.control` makes a node of your own a control. `UI.Theme` says how they look.
  
  A player uses them with a mouse, a finger, a gamepad, the keys of `UI.Keys`, Tab or a screen reader. A press on a control and the keys that use it do not reach the game under it. While a node holds back `UI.Keys` or `"all"`, the focus stays in it and arrows move it to the next control. For each control that has a name the page has an element where it is drawn, so a screen reader finds a menu as a dialog with buttons.
  
  `story.ui(view)` finds a control of a page by its role and name, says where it is and taps it, without a browser.
- 919330e: A match or a page that crashes now says why.
  
  - When a rule or a policy fails, `SessionHost` closes every link, so clients get a `TransportFailure` instead of a match that stands still. `SessionHost.pace` logs the cause. A connection served after that is closed at once, and `serve` fails.
  - `Browser.run`, `Browser.attach` and `Browser.drive` log a rule or a view that throws. The page used to go blank with nothing in the console. An asset that does not load is still a typed error for the page to handle.
- 850d0cf: An ECS system can visit several queries in one pass. Name them in `queries` on `System.define`, for example `queries: { shots, targets }`, and find their rows under the same names in the handler.
  
  - A field written through one query has its new value in the others at once, so a second shot finds the health that the first one left.
  - What any of the queries writes counts when writers in a phase need an order.
  - Name a query twice to visit the pairs of its rows.
- 332da2c: List messages in `sends` on an ECS system to send them to the node that holds the world, which hears them with `world.heard(Message)` before the next system runs. To tell the page and policies too, pass a message on with `Node.connect(world.heard(Message), Node.announce)` and list it in `emits` of the game. These replace `messages` and `events` on a system.
- a6c4cc1: `Canvas` and `Pixi` draw the fields and the HTML of `arcadekit/ui` in the canvas, at their place among the controls, in a browser that has HTML-in-Canvas. In other browsers they lie over the canvas as before. A renderer of your own can do it with `element` in its `Draw2D.Vocabulary`.
- 8b5a9c6: `UI.TextField` is a line that a player writes in, and `UI.Html` puts HTML of the page into a surface as a control. A control that `story.ui(view).find` gives has `type` and `enter`. `UI.Theme` has a `field`.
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
- 6aea66a: `session.progress()` says how deep the latest rollback went. `corrected` is `{ tick, depth }`: the first tick that ran again, and how many ticks did, up to the newest predicted one. It is `undefined` until the first correction.
  
  ```ts
  const { corrected } = session.progress()
  if (corrected) label.textContent = `Rolled back ${corrected.depth} ticks`
  ```
  
  `rollbacks` and `mispredicted` are still the totals since the session started.
- 9ae07ac: What `Draw2D` draws can lie over a world in space, on the same canvas, when one renderer draws both as `@arcadekit/gpu` does. It has places in the plane, whatever its node stands on.
  
  `Pictures` of `arcadekit/browser` has what a renderer for a graphics card needs from the browser: CSS colors as numbers, texts as pictures, and the size and state of an image.
- 50ff2a7: `UI.scroll` and `UI.Scroll` show a part of what is in them, and scroll with a wheel, a finger and the focus. `Node.each` keeps one child of a page node for each item of a list, by its key.
- 91ba7d9: Turn a stick by the camera before a session gets it. `Input.map` changes the axes of a group, and `Session.add` takes the result as the live option `input`.
  
  ```ts
  yield* Session.add("Race", Session.online(RaceGame, { room: "practice" }), {
    input: Effect.map(yaw.get, yaw => Input.map(Pad, ({ MoveX, MoveY }) => {
      const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
      return { MoveX: x, MoveY: y }
    }))
  })
  ```
  
  The other machines, a recording and a rollback hold the turned stick, so nobody else has to know where the camera points. [The input guide](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera) shows a whole page, and when to send the angle instead.
- f3fd273: Optionally split a transport into scoped, ordered endpoints with a bounded handshake and per-route backpressure. Existing hosts still accept raw connections.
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
- 3863f2a: `Particles.make` and `Particles3D.make` have `id(index)`, a number that a particle keeps for as long as it lives. Its index changes when another particle is gone, so use the number to know a particle again.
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
- a09ab48: The players of an online match can pause it together. `frozen` on `Session.add` asks the room for a pause, and the host allows it with `pause`:
  
  ```ts
  // The page
  yield* Session.add("Race", Session.online(TrackGame, { room: "practice", seats: 2 }), { frozen: menuOpen.get })
  
  // The server: each member may use 30 seconds over the whole match
  SessionHost.host(session, { match: "practice", signature: "race/1", pause: { seconds: 30 } })
  ```
  
  Every machine stops at the same tick. Timers, processes, systems and recordings do not notice the pause. `paused` on the link of the match holds the member who paused and the seconds left. The match goes on when that member lets go, leaves or has used up the allowance. A host without `pause` never stops, as before.
  
  A client driven by hand has `client.freeze(frozen)` and `client.paused`, and a host has `host.paused`.
- 3cbe0de: Describe physics with the core and provide Rapier once, as a layer. `Session.run` and `Story.simulate` are now Effects.
  
  **Physics.** Make a node a body with `Body2D.make`, or pass `Physics2D.define(options)` to `World.define` for the bodies of an ECS world. Neither names a solver, so games and views are plain values at the top of a module. A game with physics requires `Physics2D.Engine` or `Physics3D.Engine` from the program that runs it. Provide `Rapier2D.layer` or `Rapier3D.layer` there. A program that forgets the layer does not compile.
  
  ```ts
  class Ball extends Node.Service<Ball>()("Ball", {
    make: Effect.fnUntraced(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 3 })
      return { pose: body.pose.get }
    })
  }) {}
  
  const program = Effect.gen(function*() {
    const session = yield* Session.run(Session.local(Node.simulation(Ball)))
    yield* session.tick()
  }).pipe(Effect.provide(Rapier2D.layer))
  ```
  
  To move a game with physics:
  
  1. Replace `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`.
  2. Move the game and its views to the top of the module.
  3. Replace `Rapier2D.layer(options)` and `physics.layer` with `Rapier2D.layer`, which takes no options.
  4. Rename `"Rapier2D"` to `"Physics2D"` in the `before` and `after` of your systems.
  5. Rename the type `Physics2D.Integration` to `Physics2D.Definition`.
  
  The same steps apply to 3D. `Physics.withContacts` and `Physics.withDiagnostics` are gone. `Physics2D.Engine` is now the contract that a solver implements, so a layer of your own can replace Rapier.
  
  **Sessions and stories.** This change is for every game. `Session.run(session)` and `Story.simulate(game)` return an Effect that opens the session or the story. Write `yield*` before the call, and turn a plain `it` test into `it.effect`. In a script with no Effect program, use `Effect.runSync(Story.simulate(game))`. The story you get stays synchronous. `Session.run` now fails with `Session.InvalidCheckpoint` for a bad `resume` or `checkpoint`. It used to throw.
- c8f6c6c: There is one way to draw a game: nodes of the page that draw themselves, shown by a `Browser.surface` or a `Browser.game`. The views that ran for a class of nodes on every frame are gone:
  
  - `Canvas.node`, `Pixi.node`, `Three.node` and `Vgpu.node`, and the `node` of what `configure` returned. `Browser.node`, the view in HTML, stays.
  - `Renderer.define`. A renderer of your own is [a Layer for `Draw2D.Renderer2D`](https://arcadekit.dev/guides/renderers/#draw-by-hand).
  - `paint` of a `Story.simulate`. Paint the surface of a page with `Story.run`.
  
  [Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of such a view to what a node does. `Vgpu.paint` has all of vgpu, with `h.frame`, `h.effect` and `h.draw`.
  
  `Browser.run` now fails with the `Asset.LoadError` when a node draws a picture of `Node.load` that could not be loaded. Before, it stopped as if the drawing had a bug.
- 7e4151b: `Input.pointer("x", { zone, hover: false })` reads a stick on the screen. The axis is 0 until a finger, or a mouse or pen button, goes down in the zone. It then follows that pointer until it lifts. A mouse that rests over the stick no longer moves the character.
  
  Without the option an axis still follows a resting mouse, which is what a paddle needs. A saved binding keeps the option. `hover: false` without a `zone` throws a `TypeError`.
- 6ad1d65: `Browser.run` keeps only the keys a seat drives an action with from the browser. It used to keep Tab, Space, Backspace and the arrows on every page, so Tab could not reach a button. The host follows rebinding. `swallow` still replaces the list.
  
  A button, link or `<summary>` reached with the keyboard now keeps Space and Enter, and the game does not hear them. After a click, those keys go to the game when it binds them and no longer press the button as well.
  
  Arrow keys scroll the page again in a game that does not bind them. Pass `swallow` with the keys to keep if your page reads them itself.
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
- 8cf3ab7: `Draw3D.Model` plays the animations of a glTF model. `clips` lists the ones that make up the pose, each with a `time` in seconds, an optional `weight` for blending and `loop: false` to hold the last pose:
  
  ```ts
  const model = yield* Node.load(Three.gltf("/hero.glb"))
  yield* Draw3D.Model.add("Hero", {
    model,
    clips: Effect.map(Node.between(hero.seconds), time => [
      { name: "Walk", time, weight: 0.3 }, { name: "Run", time, weight: 0.7 }
    ])
  })
  ```
  
  The game keeps the time, so the same state always shows the same pose, also after a rollback.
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
- 75ab8bb: Two browsers can play one `Session.online` match over WebRTC, without a server. One player's page runs `SessionHost` and opens the link with `Transport.invite`. The other page joins with `Transport.accept`:
  
  ```ts
  // In the page that hosts
  const guest = yield* Transport.invite(invite => sendAndWaitForReply(invite), { iceServers })
  yield* host.serve("1", guest)
  
  // In the page that joins
  const connection = yield* Transport.accept(invite, reply => send(reply), { iceServers })
  ```
  
  - The game carries the invite and the reply, each one line of text, in any way it likes. Arcadekit contacts no service and has no default STUN server.
  - Confirmed ticks travel on a reliable, ordered channel. Input travels on a reliable, unordered one, so a lost packet does not hold up the input after it.
  - The hosting player can cheat, and the match ends when they leave. The [multiplayer guide](https://arcadekit.dev/guides/multiplayer/#connect-two-browsers-without-a-server) says how.
- b14b99a: Nodes that draw themselves can ask for all that a view of a canvas used to be given:
  
  | In a view | In a node |
  | --- | --- |
  | `h.lerp(match, …)`, `h.between(match, …)` | `Node.between(match.predicted(…))`, which blends now |
  | `h.pose` | `Node2D.pose`, `Node3D.pose` |
  | `h.poseOf(ref)` | `Node2D.poseOf(ref)`, `Node3D.poseOf(ref)` |
  | `h.confirmed(flag => flag.owner)` | `Node.confirmed(flag.owner)` |
  | `h.size`, `h.cost`, `h.gpuCost` | `Browser.screen` |
  | `assets` that hold back the first picture | `until`, as in `Browser.surface(Page, { size, until: page => page.ready })` |
  
  `Browser.game` takes a class of nodes that follows the root of the game, and shows it on a surface:
  
  ```ts
  Browser.game(Game, BoxView, { size: [320, 180] })
  ```
  
  - **`Node2D.pose` and `Node3D.pose` on a page are where the node is drawn**, between two ticks, with the game node that it follows. Before, they left that out, so in a node that follows another one they were `0, 0`. In a `Draw2D.layer` or `Draw3D.layer` they start at the origin of that layer.
  - **`poseOf` works in a game as well**, such as for a missile that looks for its target.
- 6aea66a: A page can join a host whose `maxPrediction` is not 12. The room returns it from `Session.Transport`, next to `signature` and `maxPlayers`:
  
  ```ts
  join: room => Effect.map(connect(room), connection => ({
    connection, member: "0", signature: "race/1", maxPrediction: 24
  }))
  ```
  
  A larger window helps players whose round trip takes longer than 12 ticks, because their own input then reaches the host in time. The host and the page need the same value. If they differ, the link is `lost` and its `reason` names both.
- 6a00b80: `arcadekit/commands` and `arcadekit/plugins` are gone, because nodes do the work of both.
  
  **Commands.** Run a request or a stream in a node of the page with `Node.fork`, which ends with its node. Where requests may overlap, make each one a node in a `Node.group`. Call `free()` on the group before `spawn` for what `Command.latest` did. [The page guide](https://arcadekit.dev/guides/page/#decide-what-overlapping-requests-do) has the other rules. Without a page, use `FiberMap` from Effect, which interrupts the older fiber of a key.
  
  **Plugins.** Export a node from a module, and declare what it needs with a `Node.Contract`. A game that lacks it does not compile. Join the components, resources and systems of several modules in `World.define`, and provide their layers where the program runs. `World.define` still refuses a missing system in `after` or `before` and two writers without an order. Nothing checks versions, `owns` or `capabilities` any more, and a world no longer carries the fingerprint of its build, so change its `version` yourself when saved data means something else.

### Patch Changes

- 9669f63: Fades of a bus or a voice start from the current gain. In Chromium a fade counted from the last change of the gain, so one that began seconds later jumped most of the way at once. This also affects ducks, `Audio.snapshot` and the crossfades of `Audio.music`.
- a962bba: A peer can no longer end a hosted match for everyone by sending input that needs more room in a commit than it took in its packet.
  
  - The host measures a frame as it writes it again, not only as it arrived. A peer whose frame is longer than 65,536 characters that way, such as one full of `1e20`, loses its link. A frame that `arcadekit` wrote itself is as long as before.
  - What a late frame pressed is no longer part of the predictions after it, so late frames cannot pile up from tick to tick.
  - The host takes in one late frame per member each tick, over however many links the member sends them.
- 7c2eb97: A tick that changes little of a large model costs less. The engine used to check the whole model against its schema after every tick. Now it checks what the tick changed. The rest passed in an earlier tick and is frozen, so it still fits.
  
  In a duel with a model of 4 kB, everything in a tick except the game's own rules took 43 µs and now takes 14 µs. A rollback that runs 12 ticks again took 540 µs and now takes 174 µs.
  
  The same models are refused as before, with the same errors. A record, a union, a class, a list of plain values and a value with a check of its own are still checked whole when anything in them changes.
- 68d1738: A hosted match keeps going when the system clock is set back. `SessionHost.pace` measured the time between ticks with the wall clock, so a time correction of more than a second, or a virtual machine that resumed, could end every match on a server with a `RangeError`. It now uses the monotonic clock. A clock that is set forward no longer makes the match run several ticks at once.
- 80edc72: A game that feeds the cost of its draws to `Quality.adaptive` now gives it the real average. The cost is 0 where nothing was drawn, and those zeros used to count, so the resolution stayed too high.
  
  `sample(0)` is skipped, and your code needs no change. A draw that is too short for the browser's clock reports a cost just above 0, so it still counts.
- dce8685: An axis bound to `Input.wheel` counts every notch once in an online session. A client that skipped a tick to hold its lead lost the notches of that tick, and one that ran two ticks for one sample counted them twice. The host repeated a notch in every tick it predicted for a player whose frames were late or missing. Keys, sticks and pointers work as before.
  
  - An axis still moves one step a tick at most. When the notches of several ticks come in together, the next ticks take one step each until none is left.
  - On an axis with a wheel and other sources, the stronger one still wins the tick. After a turn, the axis goes back to where a key or a stick holds it.
  - A frame has a new optional field. `turned` names the axes a wheel moved, each with where it stands without the wheel. `Input.sampler` fills it in, and `Input.merge` and `Input.predict` read it. A number without it is a position, so add it to a frame you build by hand for a wheel. In `Story.run`, `hold` does so for an axis that only a wheel drives.
- 1049bef: Draw the selected tick on the page again when you scrub the inspector's timeline, physics included. Selecting an earlier tick pauses the game on it, and the clock of `Browser.attach` takes the commits to draw as `clock.pause(commits)`.
  
  Fix missed clicks in the inspector's Tree, World and Activity tabs while the game is running.
- 75ab8bb: A `Transport.webSocket` or `Transport.connect` link that the other end closes still delivers the packets that had arrived, and then fails with `closed`. Before, it threw away those not yet read, so a client could miss the last confirmed ticks of a match.
- 919330e: A player who lets go of a stick or a button on a slow link now stops. When every frame of a player came too late, the host kept repeating what the player held in the last frame that was in time, for the rest of the match. It now predicts the player from the newest frame it has, late or not. A tick that is already confirmed never changes, and a frame that is in time still counts from its own tick.
- 4c9be0c: `hold` of `Story.run` presses a button once, on the first tick, and holds it after that, as a key and `hold` of `Story.simulate` do. It used to press the button again on every tick. A test that relied on that calls `press` for each press it needs.
- ef98062: Four fixes for pages whose nodes draw themselves:
  
  - **The inspector shows an earlier tick there too.** While it holds a match at the tick you picked, the nodes that follow the match are drawn as the game was at that tick, and a node that was not there yet is not drawn. A game node that has gone since then is not drawn, because what followed it is gone.
  - **A surface has round corners when its CSS says so.** `border-radius` on `[data-arcadekit-surface]` cuts the picture as it cuts a canvas. Before, the corners stayed square unless you added `overflow` yourself.
  - **`Node.Observed` keeps an Effect that answers with a branded string**, such as `Player.Id`. The types left it out before.
  - **A node can be where another one is**, as in `Node2D.bind(Node2D.poseOf(raft))`. Before, the page stopped with "signals still answer each other".
  
  The guides, the READMEs and the skill now draw with nodes.
- a94e1f6: The state of a game, its props, the components and resources of an ECS world and the messages of the authority reach a checkpoint, a client and a replay with the values they had. A `Node.state` or the props of a root take a `schema` for a value JSON does not hold.
  
  - A `bigint` in a world could not be saved, and a `bigint` in a `Message.authority` stopped the host. Both work now.
  - `Infinity` and `NaN` in a world were saved as `null`, so the checkpoint was refused or resumed with another value.
  - A client and a replay ignored a `Message.authority` with a field that its schema writes in another form, such as `Schema.NumberFromString`. The host had heard it, so the two went on with different games. `Infinity`, `NaN` and a required `undefined` had the same effect.
  
  `Policy.submit` encodes the message, and the host now reads it from that JSON as every client does. A message with no JSON form in its schema throws in `Policy.submit` and in `session.submit`. `Policy.Submission` has the JSON as `body`.

## 1.0.0-alpha.2

### Patch Changes

- 31fe58b: Ship an Arcadekit skill for coding agents with the core package. Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` for task-specific guides on modeling, testing, rendering and extending a game.
- 293f554: Match the inspector to the documentation with a lavender accent, the Arcadekit pixel logo and bundled fonts that work offline. Choose a screen corner from a 2×2 picker using the mouse, touch or arrow keys.
  
  Fix missed clicks when switching Profile views or toggling collisions while the game is running.

## 1.0.0-alpha.1

### Major Changes

- 54ba905: Rebuild Arcadekit on Effect 4 with typed scenes, deterministic simulation and replay. Canvas ships with `arcadekit`. Install the matching version of `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` to use another renderer. Games using the 0.7 API need to migrate. Start with the [Gem Run tutorial](https://arcadekit.dev/start/).
- 4401044: Move the Rapier solvers to `@arcadekit/rapier`. Import `Rapier2D` from `@arcadekit/rapier/2d` or `Rapier3D` from `@arcadekit/rapier/3d`. Install the matching `@dimforge/rapier2d-compat@0.21.0` or `@dimforge/rapier3d-compat@0.21.0` peer.
  
  Update body, shape, joint and engine service imports to use `arcadekit/physics/2d` or `arcadekit/physics/3d`.
  
  Import `freeze` from `arcadekit/Utils` to recursively freeze scene data in place.
