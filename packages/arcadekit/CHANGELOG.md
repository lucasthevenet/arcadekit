# arcadekit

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
- 023c3d2: A coding agent can play your running game, when you allow it:
  
  ```ts
  import { DevToolsVite } from "@arcadekit/devtools/node"
  
  export default { plugins: [DevToolsVite.plugin({ input: true })] }
  ```
  
  - `list_actions` tells which actions the page has and which messages its matches take. `play` holds actions and sends messages for exact numbers of ticks. A paused game runs those ticks and stands still again.
  - The input joins the keys of the person at the seat, so it is routed, recorded and rolled back like them. No tool sets the state of a node.
  - `arcadekit-devtools --input` and `DevToolsServer.layer({ input: true })` allow it without Vite, and `webMcp: { input: true }` for an agent in the browser.
  - The handle of `Browser.attach` has `controls`, for a tool that plays: `hold` keeps an action held for a seat, and `tell` sends a message. `Inspect.Host` has them too, with the type `Inspect.Controls`.
- 3338cb5: A coding agent can read and pause your running game over MCP. With Vite, add one plugin, and the game does not change:
  
  ```ts
  import { DevToolsVite } from "@arcadekit/devtools/node"
  
  export default { plugins: [DevToolsVite.plugin()] }
  ```
  
  `vite dev` then shows the inspector panel and serves the tools at `http://127.0.0.1:4784/mcp`. Install `@effect/platform-node` beside `@arcadekit/devtools` for it.
  
  - The agent reads the logs, the activity, the profile, the nodes and the ECS worlds, at the live tick or at an earlier one that is still kept. It can compare two ticks, wait for a log or an event, and save a checkpoint, a recording or a profile to a file.
  - `pause`, `step` and `resume` move the same clock as the panel. The launcher says **Paused** while the game stands still.
  - The logs stay after a page is loaded again, and a game that broke says why. The last three games that ended can still be read.
  - `DevToolsHeadless.layer` adds the rooms of a server that has no page. `DevToolsServer.layer` and the command `arcadekit-devtools` run the server without Vite.
  - In a browser with WebMCP, the page offers the same tools without a server. Set `webMcp: false` to turn that off.
  - `Inspect.install` gives sources to every game that is provided with none, for a tool that is loaded beside a program.
  
  **Breaking:** in `Inspect.Sources`, the function that `register` returns now gets the `Exit` with which the game ended.
- d5995e6: `Quat.lookRotation` looks along a direction, as an `Option` that is none for a direction of 0, `Quat.rotateTowards` turns at an even rate, `Quat.fromTo` turns one direction to another, `Quat.angleBetween` says how far apart two rotations are, and `Quat.toEuler` reads yaw, pitch and roll. [Aim and turn in space](https://arcadekit.dev/guides/math/#aim-and-turn-in-space) shows how.
  
  **Breaking:** `Quat.fromEuler` takes `{ yaw, pitch, roll }` in place of `{ x, y, z }`. It turns by yaw first, so the horizon stays level. For one angle, write `yaw` for `y`, `pitch` for `x` or `roll` for `z`. For several, multiply a `Quat.fromAxisAngle` for x, y and z in that order.
- f8d0535: `Animation.add(name, clips)` adds a node that plays clips. It has `play`, `pose`, a signal for each marker and one for the end of a clip, and it is saved and rolled back with the game. A page can have one too. `Draw2D.AnimatedSprite` draws the pose of a sprite. `Animation.model` is for the clips of a glTF model, whose pose `Draw3D.Model` takes as its `clips`.
  
  **Breaking:** `Animation.sprites` replaces `Animation.define`. Markers are an object, `blend` belongs to the clip that fades in, and `send` with the `on` of a clip is gone, because handlers say what to play. The state has another shape, so saves that hold one are refused. [Migration](https://arcadekit.dev/guides/migration/#animation) lists each old name beside its replacement.
- 2f16042: A node that draws can blend any value between two ticks, not only one number. `Node.between(value, mix)` gives `mix` the value the last tick showed, the value now and how far the display is between them, and returns what `mix` returns.
  
  ```ts
  import { Quat, Vec3 } from "arcadekit/math"
  
  class DroneView extends Node.Service<DroneView>()("DroneView", {
    make: Effect.fn(function*(drone: Node.Observed<typeof Drone>) {
      // A rotation turns the short way round.
      const rotation = Node.between(drone.facing, Quat.slerp), at = Node.between(drone.at, Vec3.lerp)
      yield* Node3D.bind(Effect.map(Effect.all({ at, rotation }), ({ at, rotation }) => ({ ...at, rotation })))
      yield* Draw3D.Box.add("Body", {})
    })
  }) {}
  ```
  
  `mix` sees both values, so it can also return `now` when a thing was put somewhere else.
- 1f9bc9f: `Node.between` blends the state of a page too. Before, it gave the value of the tick, so what moved with a clock of the page stuttered on a display that is faster than the ticks. It works for `Node.state`, the `left` of a timer, `Node2D.pose` and `Node3D.pose`, and for bodies and ECS worlds that a page holds.
  
  ```ts
  class Banner extends Node.Service<Banner>()("Banner", {
    make: Effect.gen(function*() {
      const x = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 120 * dt)))
      yield* Draw2D.Text.add("Words", { x: Node.between(x.get), y: 40, value: "Ready", font: "16px sans-serif", fill: "white" })
    })
  }) {}
  ```
  
  A value that a tick puts somewhere else now glides there within that tick, as one of a game does. Read it without `Node.between` to let it jump. What is set between two ticks, as by a click or in `Node.frame`, is there at once.
- f911937: The game can play for a player. `Input.drive` works the controls of the player whose branch a node is in, and `fill` keeps players in a match that nobody controls.
  
  ```ts
  class Bot extends Node.Service<Bot>()("Bot", {
    make: Input.drive(Pad, Effect.gen(function*() {
      if (yield* Player.here) return undefined
      const x = yield* (yield* Car).x
      return { Steer: -Math.sign(x), Boost: Math.abs(x) < 1 }
    }))
  }) {}
  
  Session.here({ fill: 4 })
  ```
  
  - The bot says what it does at the start of each tick. That takes the place of the whole group of actions, and `undefined` leaves them to the devices. In the bot, `Input.read` gives what the devices say.
  - Presses and captures work as they do for a person. What a bot holds down is part of the match, so saves, replays and rollback repeat it. Nothing is sent for a bot.
  - `fill` of `Session.here`, `Session.run`, `Room.open` and `Story.simulate` adds players with `Player.here` false. A seat that is added takes over one of them. With no seat that plays, the match plays itself.
- 3cc1019: `reflect` of `Vec2` and `Vec3` bounces a velocity off the normal of a hit, and `projectOnPlane` slides it along the surface. `project` gives the part along another vector. `angleBetween(normal, up)` is the slope of a surface in radians, from 0 for a floor to π for a ceiling. A normal can have any length, and one of zero leaves the velocity as it is. [Bounce, slide and slopes](https://arcadekit.dev/guides/math/#bounce-slide-and-slopes) shows how.
- 3b4c7fd: `Node.box(name, own, inside)` puts a part of a node into a box, such as shapes that move or fade together, without a class for it. `own` says what the box is, with `Node2D.place` or `Draw2D.item`, and `inside` adds what goes into it. State, handlers, timers and `Node.free` in there are still those of the node that writes it.
- f911937: A part of the game can belong to a player. Each of its nodes knows whose it is and hears only their controls, so no player id has to go from node to node.
  
  ```ts
  class Car extends Node.Service<Car>()("Car", {
    make: Effect.gen(function*() {
      const { slot } = yield* Player.Me
      const x = yield* Node.state(slot * 20)
      yield* Node.connect(Input.pressed(Pad.Dash), () => x.update(x => x + 6))
      yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Move }) => x.update(x => x + Move)))
      return { x: x.get }
    })
  }) {}
  
  class Track extends Node.Service<Track>()("Track", {
    make: Effect.gen(function*() {
      const cars = yield* Player.each("Cars", Car)
      return { cars: cars.all }
    })
  }) {}
  ```
  
  - `Player.each` keeps a branch for each player, from when they join until they leave. `Player.group` opens branches for the players you name.
  - `Player.Me` is the `id` and the `slot` of the player, and `Player.here` says whether they are at the controls.
  - `Input.read`, `Input.pressed` and `Input.capture` are about the player of the branch. With `players: 1` the whole game is one branch. A node that asks for the controls of nobody does not compile.
  - `Player.of(id)` and `Player.anyone` read, hear and hold back the controls of a player you name, and of everybody. A press of `Player.anyone` brings `{ by }`.
  - `Player.joined` and `Player.left` bring the `id` and the `slot`. The branches of the player are there when either is told.
  - A checkpoint holds whose a branch is, and the inspector shows it.
  
  `Node.players`, `Node.joined`, `Node.left`, `Node.input`, `Node.pressed` and `Node.capture` are gone.
- f911937: A part of the page can belong to a seat, which is a place at this machine with devices and bindings of its own. Every node in it has the controls of that seat, and a HUD knows whom the seat plays.
  
  ```ts
  class Hud extends Node.Service<Hud>()("Hud", {
    make: Effect.fn(function*(car: Node.Observed<typeof Car>) {
      const help = yield* Node.state(false)
      yield* Node.connect(Input.pressed(Keys.Help), () => help.update(open => !open))
      return { boosts: car.boosts, help: help.get, boost: Input.press(Pad.Boost) }
    })
  }) {}
  
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Race", Race)
      yield* Seat.follow(Car, Hud, { in: match })
    })
  }) {}
  
  Browser.run(ScreenView, element).pipe(Effect.provide(Input.layerSeats([{ controls: Left }, { controls: Right }])))
  ```
  
  - `Seat.each` keeps a branch for each seat, or with `in` for each seat that plays in a match. `Seat.follow` follows the nodes of a game that belong to the people at this machine. `Seat.group` opens branches for the seats you name.
  - `Seat.Me` is the seat of the branch, and `Player.Me` the player it plays. `match.mine` lists the seats that play.
  - `Input.read`, `Input.pressed` and `Input.capture` work in the branch of a seat too. `Input.press(Pad.Boost)` presses a button for it, and `Input.bindings` holds its keys. A click in the view of such a branch counts for its seat.
  - `Seat.of(seat)` and `Seat.anyone` are for a node that is about several seats. A press of `Seat.anyone` brings `{ by }`.
  - A page that listens to an action without a table of keys does not compile. `Input.layer` takes the place of `actions` of `Browser.run`, `Browser.attach` and `Story.run`.
  - The inspector shows the seat of a branch.
  
  `Node.press` and `Input.Bindings`, whose calls name a seat, are gone.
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
- 072b4fd: Hear the contacts of a world with `Node.connect(world.heard(Physics2D.Contact), ...)`, or `Physics3D.Contact`, in the node that holds it. A body that is a node has the signals `entered` and `exited` instead. Remove the solver's `events` option and the implicit world event handlers.
- 9a27dc3: What a player can do and which keys do it are two things now. A game declares its actions without a device, and the page brings a table of keys for them:
  
  ```ts
  // Beside the rules
  export const Pad = Input.actions("Pad", { Steer: Input.axis({ steps: 127 }), Boost: Input.button(), Close: Input.button() })
  
  // Beside the page
  export const PadKeys = Input.bind(Pad, {
    Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.12 })],
    Boost: [Input.key("Space"), Input.pad("South"), Input.pointerDown()],
    Close: [] // Only a button of the page has it
  })
  Browser.run(ScreenView, element).pipe(Effect.provide(Input.layer(PadKeys)))
  ```
  
  An action without a line, a key for an axis and a page without a table for one of its actions do not compile. A test of the rules and a server name no key at all.
  
  - **Several people at one machine** have a table each: `Input.layerSeats([{ controls: [Letters], pad: 0 }, { controls: [Arrows], pad: 1 }])`.
  - **A preset** is another table. `keys.use(Arrows)` gives it to the seat, and `keys.reset()` goes back.
  - **`Input.pointerDown()`** is the source for a mouse button, a pen or a finger. It counts when the pointer goes down, which `Input.click()` did not say.
  - **`Input.pointer("x")`** is where the pointer is on the picture. A mouse keeps its last place there while it is over HTML, so the aim no longer jumps to the middle. A finger counts while it is down, and of several the first one.
  
  **Breaking**
  
  - `Input.axis` and `Input.button` take no sources and no `seats`. Write them in `Input.bind`.
  - `input`, `seats` and `pads` of `Browser.run`, `Browser.attach` and `Story.run` are gone. Provide `Input.layer` or `Input.layerSeats`.
  - `Input.click` is `Input.pointerDown`.
  - `surface`, `zone` and `hover` of a pointer are gone, and the type `Input.Zone`. A pointer is always on the picture. Where a player sees something to touch, use [`h.hold(action)`](https://arcadekit.dev/guides/input/#hold-an-action-with-an-element) or `hold` of a control.
  - `keys.rebind` and `keys.sources` are gone. Use `keys.change`, `keys.use`, `keys.slots` and `keys.label`.
  - `Input.layerBindings` is `Input.layerStore`.
  - `Input.sampler` and `TestDevices.seats` take `controls`, a list of tables, in place of `actions`.
  - `UI.Keys` holds the actions and `UI.DefaultKeys` their keys. Give the latter to `Input.layer`.
  
  Action IDs, recordings and the network format stay the same. Saved keys and gamepad buttons load as they are. A saved binding with a `zone` is left out, and its action has the keys of the table again. The [upgrade guide](https://arcadekit.dev/guides/migration/#input) lists each old name beside its replacement.
- 0b131b6: `arcadekit/ui` has controls: nodes of a page that are laid out and draw themselves with any 2D renderer. `UI.Label`, `UI.ProgressBar` and `UI.TextureRect` show something, `UI.Button` and `UI.Slider` are used, `UI.column`, `UI.row`, `UI.grid` and `UI.stack` arrange what is below a node, `UI.Column` and the others do so for a part of a node, and `UI.control` makes a node of your own a control. `UI.Theme` says how they look.
  
  A player uses them with a mouse, a finger, a gamepad, the keys of `UI.Keys`, Tab or a screen reader. A press on a control and the keys that use it do not reach the game under it. While a node holds back `UI.Keys` or `"all"`, the focus stays in it and arrows move it to the next control. For each control that has a name the page has an element where it is drawn, so a screen reader finds a menu as a dialog with buttons.
  
  `story.ui(view)` finds a control of a page by its role and name, says where it is and taps it, without a browser.
- 919330e: A match or a page that crashes now says why.
  
  - When a rule or a policy fails, the room refuses every link as `closed`, so pages learn of it instead of showing a match that stands still. `Room.pace` logs the cause.
  - `Browser.run`, `Browser.attach` and `Browser.drive` log a rule or a view that throws. The page used to go blank with nothing in the console. An asset that does not load is still a typed error for the page to handle.
- 57fc423: A match can dig in its land. `Land.change` takes a circle and a height for each corner in it, as `Land.edit` does.
  
  ```ts
  yield* Node.connect(shell.entered, Effect.fn(function*() {
    const { x, z } = yield* shell.pose.get
    yield* Land.change({ x, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
  }))
  ```
  
  - `Land.at` has the new ground at once. Bodies, rays and `slide` meet it from the next tick on, and what lies on it wakes up.
  - A rollback brings back the ground of then.
  - A save, a recording and the start of a player who joins have only the squares of 32 by 32 cells that changed. The nearest go to a player first, and a page that comes back gets only what changed since.
  
  **Breaking:** a checkpoint has format 10 and a recording has format 15. Those from before are refused. Peers speak wire version 25, so update pages and servers together.
  
  See [the guide](https://arcadekit.dev/guides/land/#dig-during-a-match).
- 850d0cf: An ECS system can visit several queries in one pass. Name them in `queries` on `System.define`, for example `queries: { shots, targets }`, and find their rows under the same names in the handler.
  
  - A field written through one query has its new value in the others at once, so a second shot finds the health that the first one left.
  - What any of the queries writes counts when writers in a phase need an order.
  - Name a query twice to visit the pairs of its rows.
- 332da2c: List messages in `sends` on an ECS system to send them to the node that holds the world, which hears them with `world.heard(Message)` before the next system runs. To tell the page and policies too, pass a message on with `Node.connect(world.heard(Message), Node.announce)` and list it in `emits` of the game. These replace `messages` and `events` on a system.
- a6c4cc1: `Canvas` and `Pixi` draw the fields and the HTML of `arcadekit/ui` in the canvas, at their place among the controls, in a browser that has HTML-in-Canvas. In other browsers they lie over the canvas as before. A renderer of your own can do it with `element` in its `Draw2D.Vocabulary`.
- 9a27dc3: A player can exchange one key and keep the others. `keys.slots(action)` has one entry for each key, gamepad button, mouse button, stick and end of an axis, and `keys.listen(slot)` waits for what takes its place:
  
  ```ts
  const keys = yield* Input.bindings
  const [space, south] = yield* keys.slots(Pad.Jump)
  yield* keys.listen(space) // The gamepad still jumps
  yield* keys.change(Pad.Run, Input.key("KeyA"), Input.key("KeyQ")) // The same without waiting, for one end of an axis
  ```
  
  Another action of the same group that has the new key gets the old one, so no action loses its key. `keys.cancel` ends the wait, and so does a key or a gamepad button that does not fit the slot.
  
  **Breaking**
  
  - `keys.listen(action)` adds a key to a button. It replaced everything that drove the action, so a new key took the gamepad away. It no longer takes an axis, which had no key left afterwards. Pass one of its slots.
  - `keys.reset` is a function: `keys.reset()` for everything, or `keys.reset(action)` for one action.
  - The buttons of a mouse have names: `Input.pointerDown("Right")`. The option `button` took a number, and 1 was the right one and 2 the middle one. A saved binding keeps the numbers that the browser gives them.
  
  An axis that a player lost in this way gets its declared keys back. The saved form stays the same, and holds only what differs from the defaults.
  
  The browser no longer opens its menu, scrolls or leaves the page when a player uses a button of the mouse on a surface that the game has bound. `story.tap` also pushes a stick and clicks.
- b53307d: `Session.NodeFailed` says which functions the node had called. The stack of the error lists each `Effect.fn` with its file and line, so a rule that fails deep in a helper shows what asked for it. It used to show only a line inside Arcadekit. Functions made with `Effect.fnUntraced` leave no trace, as in Effect.
- 8b5a9c6: `UI.TextField` is a line that a player writes in, and `UI.Html` puts HTML of the page into a surface as a control. A control that `story.ui(view).find` gives has `type` and `enter`. `UI.Theme` has a `field`.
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
- e7871d6: `damp`, `smoothDamp` and `spring` of `Scalar`, `Vec2`, `Vec3` and `Quat` go after a target that can move at any time, and give the same result at any tick rate. `Scalar.dampAngle`, `Scalar.smoothDampAngle` and `Scalar.springAngle` do so for an angle. `Scalar.exp` is `Math.exp` with the same bits in every browser. [Go after a target](https://arcadekit.dev/guides/math/#go-after-a-target) shows how.
- 53c0b94: Bodies in space stand on [land](https://arcadekit.dev/guides/land/).
  
  **Saves, checkpoints and replays of a game with physics in space from before do not load.** `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before. Physics in the plane is not touched.
  
  If you wrote a solver of your own, `step` gets the `ground` as its last argument, and the snapshot keeps it. `Physics.Ground` says what is in it.
- 0e39621: A page knows which of its own state it has set because of a prediction. `Node.confirmed(alarm.get)` fails for such state and names the node, where it would have passed a hit that never was for one that every machine agrees on. This holds for whatever a handler of a predicted signal or a process that reads a prediction sets, adds or starts: state, modes, timers, tweens, the members of a group and the rows of `Node.each`. Set it from `signal.confirmed`, `match.read` or `Node.confirmed(value)` instead, in a handler or a process that asks for nothing predicted.
  
  `Node.confirmed(Node.leaving)` is false until every machine agrees that the game node is gone.
- 9a27dc3: An element of the page can hold an action, for a brake or a wheel under a thumb:
  
  ```ts
  h.button.attrs(h.hold(Drive.Brake)).children("Brake")
  h.div.class("wheel").attrs(h.hold(Drive.Steer)) // 0 in the middle, 1 at the right edge
  h.div.class("lever").attrs(h.hold(Drive.Lift, { along: "y" }))
  yield* UI.Button.add("Brake", { label: "Brake", hold: Drive.Brake }) // On a canvas
  ```
  
  It lasts from when a pointer goes down on the element until that pointer lifts, wherever it goes, and for several fingers at once. Space and Enter hold a button that has the focus. The game reads all of it like a key, so it is recorded, replayed and predicted as before. It ends early when the element is disabled or gone, when a menu captures everything, and when the window loses the focus.
  
  `UI.control` takes `hold` as well: a button with `role: "button"`, and an axis with `role: "image"`. A sampler of `Input.sampler` has `hold(action, value)`, for a host of your own.
  
  Use it in place of a zone that lies under a button, and of `pointerdown` and `pointerup` handlers that keep what is held in a node. See [holding an action with an element](https://arcadekit.dev/guides/input/#hold-an-action-with-an-element).
- c3bd0dc: `Spatial2D` and `Spatial3D` index any list. Pass the items and a function that gives the box of one, and queries give back the items.
  
  ```ts
  const index = Spatial2D.grid(boids, boid => Bounds2.point(boid.at), { cellSize: 20 })
  const next = index.nearest(boid.at, { maxDistance: 20, where: other => other !== boid })
  ```
  
  **Breaking:** `Spatial2D.grid(entries, options)` and `Spatial2D.bvh(entries)` take the bounds as a function, `hit.entity` is `hit.item`, and `where` replaces `exclude`. Equal distances come in the order of the list. [Migration](https://arcadekit.dev/guides/migration/#spatial-indexes) lists each old name beside its replacement.
- 6ada15c: The inspector, the profiler and the collision lines move out of the core into `@arcadekit/devtools`. A game that does not install it no longer downloads them. Attach the panel with a layer. Provide `DevTools.layer` to `Browser.run` or `Browser.attach`, and it finds the page by itself:
  
  ```ts
  import { DevTools } from "@arcadekit/devtools"
  
  Browser.run(GameView, element).pipe(
    Effect.provide([
      Canvas.layer, Input.layer(PadKeys),
      import.meta.env.DEV ? DevTools.layer({ open: true, maxTicks: 600 }) : Layer.empty
    ]),
    Effect.scoped
  )
  ```
  
  - The panel lists every game that runs under the layer, grouped by game in its picker. A page that `Browser.game` made goes by the name of its game, a room by its own name, and with more than one game each part names its game, such as `Depot · Page`. It keeps the ticks of each, so a game that you pick later shows what it did before.
  - When the game on show ends, the panel shows the next one. It keeps its tab and its corner, and stays open or minimized.
  - Minimizing the panel, or leaving a game, resumes a game that the panel paused. A game that another tool paused stays paused.
  - Other tools, such as a `Profiler`, can watch the same games.
  - `DevTools.DevTools` is the panel as a service, with `open`, `close`, `checkpoint`, `recording` and `profile`. Its `watch` adds a session that you step yourself.
  - `Inspect` from `arcadekit/inspect` is what the panel is built on, for a tool of your own. It hears of every running game, reads the nodes and worlds of a commit, and opens checkpoints and recordings.
  
  **Breaking:** `arcadekit/inspector` is gone, and so are `Inspector.mount`, `Inspector.layer(source, options)` and `Inspector.Handle`. Install `@arcadekit/devtools` in the version of your `arcadekit`.
  
  | Before | Now |
  | --- | --- |
  | `import { Collisions, Profiler } from "arcadekit/inspector"` | `import { Collisions, Profiler } from "@arcadekit/devtools"` |
  | `Inspector.mount(handle, options)` and `Browser.drive` | `Effect.provide(DevTools.layer(options))` around `Browser.run` |
  | `Inspector.mount(session, options)` | `devtools.watch(session)` on the `DevTools.DevTools` service |
  | `panel.stop` | Close the scope of the layer |
  | `Inspector.Unavailable` when another tool watches the game | Both tools watch it |
- a01f86a: `Draw2D.item({ visible, opacity })` hides a node with all below it, or lets what is behind them through. The opacities of nodes in each other multiply.
  
  `Draw2D.Rect` takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. `h.rect` of `Canvas.paint` and `Pixi.paint` does too.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw both, and `clip`, which cuts shapes to a box. What one `fade` lets through, another one around it lets through more of. PixiJS used the last one alone.
- dee1486: `Draw2D.item({ scale, pivot })` draws a node with all below it larger, squashed or mirrored about a point, for a squash, a pop or a flip. The game does not know of it, so a body keeps its shape. `Node2D.pose` on a page says where the node is drawn then. `Node2D.toLocal` gives a point as a node sees it, such as the end of a beam, in a game and on a page. What `Node2D.bind` or `Node3D.bind` is given can ask where its node is, so a gun can turn to its target. A control of `arcadekit/ui` takes a `scale` that keeps its room. A slider and a list follow the finger when they are mirrored, scaled or under a camera that zooms.
  
  A renderer of your own for `Draw2D.Renderer2D` has to draw `transform`, which puts shapes through a matrix.
- 38a616d: 3D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics), in the new package `@arcadekit/jolt`. `Rapier3D` and `@arcadekit/rapier/3d` are gone.
  
  Bodies, shapes, joints, queries and settings keep their names, so a game changes where the program provides the layer:
  
  ```ts
  // Was: import { Rapier3D } from "@arcadekit/rapier/3d"
  import { Jolt3D } from "@arcadekit/jolt/3d"
  
  await Effect.runPromise(run.pipe(Effect.provide(Jolt3D.layer)))
  ```
  
  1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @arcadekit/rapier @dimforge/rapier3d-compat`. Jolt has no peer of its own.
  2. Replace `Rapier3D.layer` with `Jolt3D.layer`.
  3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers.
  
  **Saves, checkpoints and replays of a 3D game with Rapier do not load.** They hold the memory of the solver, which only that solver reads. `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.
  
  What gets better:
  
  - Hulls with many corners on a flat side no longer fall through a mesh.
  - `slide` stops at a wall of any size, and climbs a step only up to the height it was given.
  - A body slides and rolls over the seams of a floor made of boxes or of a compound.
  - A joint with a motor stops at its limit.
  - The bytes that the solver saves with each tick have no mesh in them.
  
  What to know:
  
  - Two meshes that touch do not report a contact.
  - A coin of 2 cm can fall through a mesh. One of 5 cm does not.
  - Small bodies that hit each other fast, such as dominoes, need more `substeps` than with Rapier to fall as fast.
- 4954ef1: 2D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics) too. The package `@arcadekit/rapier` is gone, and with it `Rapier2D`.
  
  Bodies, shapes, joints, queries and settings keep their names, so a game changes where the program provides the layer:
  
  ```ts
  // Was: import { Rapier2D } from "@arcadekit/rapier/2d"
  import { Jolt2D } from "@arcadekit/jolt/2d"
  
  await Effect.runPromise(run.pipe(Effect.provide(Jolt2D.layer)))
  ```
  
  1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @arcadekit/rapier @dimforge/rapier2d-compat`.
  2. Replace `Rapier2D.layer` with `Jolt2D.layer`.
  3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers.
  
  **Saves, checkpoints and replays of a 2D game with Rapier do not load.** They hold the memory of the solver, which only that solver reads. `Session.run` fails with `InvalidCheckpoint`.
  
  What gets better:
  
  - Bodies slide over a floor of tiles without catching on the seams.
  - Thin planks do not fall through a polygon with notches.
  - `slide` climbs a step up to the height it was given, and no further. It keeps its speed on a flat floor.
  - The solver saves about a quarter of the bytes in each tick, or less.
  - The download is 0.5 MB and not 1.3 MB, and 3D shares it.
  
  What to know:
  
  - A tick with 500 balls takes 3.5 ms and not 1.7 ms. With 500 boxes it takes 2.6 ms and not 2.2 ms.
  - A plank of 1 m that is 2 to 6 cm thin and flies at 45 m/s or more can, rarely, pass a floor of tiles.
  - Two ropes that cannot both hold throw what hangs on them. Give one of them slack, or use a spring.
- 383fea9: `arcadekit/land` makes ground with hills. Bodies stand on it, and Three.js draws it.
  
  ```ts
  import { Land } from "arcadekit/land"
  import { Noise } from "arcadekit/math"
  
  const rolling: Noise.Pattern = { size: 90, octaves: 4 }
  const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })
  
  // In the game
  const land = yield* Land.add("Hills", hills, { friction: 0.8 })
  return { land }
  // In what draws it
  yield* Draw3D.Land.add("Hills", { land: valley.land, material: grass })
  ```
  
  - `Land.add` makes a land a part of the match. Bodies, rays and `slide` of `arcadekit/physics/3d` meet it. Several lands are one ground.
  - `Land.at` asks a match what is at a place, and `Land.placeAt` asks one land. Both give the height, the normal and the slope.
  - `make` of a node cannot ask the match for its ground, because it runs again for whoever joins. The handler that adds a node asks `Land.at` and gives it the height as a prop.
  - `Draw3D.Land` draws it around the camera, with the same triangles that bodies stand on.
  
  - `Land.make` calculates a land, and `Land.image` loads one from a grey PNG with 16 bits a pixel. Either can have holes.
  - `Land.edit` gives another land, with a crater, a level place for a village or a hole in it.
  - `Land.encode` and `Land.decode` store a land as bytes. Rolling hills of 512 by 512 cells take about 400 KB.
  - A land has a `name` that follows from its heights and its place. A save and a room have that name and none of the heights.
  - For a renderer of your own, `cornersOf` of `arcadekit/Utils` gives the corners of a land.
  
  See [the guide](https://arcadekit.dev/guides/land/).
- 6aea66a: A page can show how the network is doing. `match.progress` says how far this machine predicts ahead of the room, how often it was corrected and how deep the latest correction went. `corrected` is `{ tick, depth }`: the first tick that ran again, and how many ticks did, up to the newest predicted one. It is `undefined` until the first correction.
  
  ```ts
  const { corrected } = Option.getOrThrow(yield* match.progress)
  const label = corrected ? `Rolled back ${corrected.depth} ticks` : ""
  ```
  
  `rollbacks` and `mispredicted` are the totals since the page joined.
- 9ae07ac: What `Draw2D` draws can lie over a world in space, on the same canvas, when one renderer draws both as `@arcadekit/gpu` does. It has places in the plane, whatever its node stands on.
  
  `Pictures` of `arcadekit/browser` has what a renderer for a graphics card needs from the browser: CSS colors as numbers, texts as pictures, and the size and state of an image.
- 1667e95: A physics query can leave out several bodies. `exclude` takes one reference, as before, or a list of them. A ray can skip a whole team, or go on past its first hit.
  
  ```ts
  const mates = (yield* Node.all(Soldier)).filter(it => it.team === team).map(it => it.ref)
  const enemy = yield* Body2D.raycast(from, way, 50, { exclude: mates })
  ```
  
  This works for `raycast`, `castShape`, `overlap` and `point`, for `body.slide`, and for the same queries and `moveCharacter` of an ECS world. An empty list leaves out nothing, and so does a reference to something that is gone. A solver of your own now gets either form in `exclude`.
- fe83f91: A 3D level can be a mesh. `Shape.mesh` takes the vertices and triangles of a surface, such as a cave, a race track or hills. Bodies slide over its edges without a bump, and `slide` walks over it.
  
  ```ts
  const cave = Body.fixed({ shape: Shape.mesh({ vertices: position.array, triangles: index.array }) })
  ```
  
  A mesh has no inside, so only fixed and kinematic bodies take one. The types refuse a mesh for a dynamic body, a sensor, an area, a part of a compound and a query. `Shape.read` gives its numbers back.
  
  A checkpoint holds the name of a mesh and none of the triangles that `make` gives again. The guide has the numbers.
  
  - `Shape.Shape` of `arcadekit/physics/3d` has a new kind, `"mesh"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it.
  - `Shape.Solid` is every shape but a mesh. Write it where your code takes a shape for a dynamic body, an area or a query.
  - `Body.Definition` of 3D is now a union: `Body.Solid`, and `Body.Surface` for what may be a mesh. An interface cannot extend it, so extend `Body.Solid`. An update that makes any definition dynamic or a sensor, such as `{ ...now, sensor: true }`, has to name its shape too. `Body.schema` has no `fields` any more.
  - A 3D body that is written by hand and is wrong, such as a sphere with a radius of -1, now ends its game when it is made. Before, only a player who joined was refused.
- f996847: A `Transport.Connection` carries bytes as well as text. `send` takes a `Transport.Packet`, which is a string or a `Uint8Array`, and `receive` gives back what was sent. This holds for a WebSocket, a WebRTC link, a `MessagePort`, `Transport.pair`, `Transport.multiplex` and `TestNetwork`.
  
  A protocol of your own that has only text says so where it reads: `typeof packet === "string"`. `maxPacketBytes` and `maxQueuedBytes` count bytes as they are, and text as UTF-8 as before.
  
  Both ends of `Transport.multiplex` need this version, because the first packet of its handshake has a new number.
- 50ff2a7: `UI.scroll` and `UI.Scroll` show a part of what is in them, and scroll with a wheel, a finger and the focus. `Node.each` keeps one child of a page node for each item of a list, by its key.
- 8eb9474: The inspector shows what your nodes log. **Activity** has a **Log** row for each entry, in the tick it belongs to, and `devtools.logs` returns the last thousand entries of all the games with their game, node, tick and level:
  
  ```ts
  const devtools = yield* DevTools.DevTools
  const logs = yield* devtools.logs
  ```
  
  - You need no logger for it, and the loggers of your program go on as before. A tick that a rollback ran again is in the log once, and the entries of a game stay after it ends.
  - A room that `Room.open` opens under `DevTools.layer` is in the panel under its own name.
  - A session that you step yourself is measured against the rate of its game, not against 60 ticks a second. `hz` still sets another one.
  - A tool of your own can hear the logs too. Give `Inspect.Sources` a `logger`, and `Inspect.originOf` says which node an entry is from. `register` gets the name of the game as its second argument.
  - What the nodes log while the panel reads a checkpoint or a recording goes nowhere.
- f664d14: The `make` of a node without props can be an Effect, as in Effect's own `Context.Service`:
  
  ```ts
  class Lamp extends Node.Service<Lamp>()("Lamp", {
    make: Effect.gen(function*() {
      const lit = yield* Node.state(false)
      return { lit: lit.get, light: lit.set(true) }
    })
  }) {}
  ```
  
  A function still works. The guides now write one with props as `Effect.fn(function*(props) { ... })`, and handlers and methods with `Effect.fn` too.
- 91ba7d9: Turn a stick by the camera before a match gets it. `Input.map` in the branch of a seat changes the axes of a group:
  
  ```ts
  class HeroCamera extends Node.Service<HeroCamera>()("HeroCamera", {
    make: Effect.gen(function*() {
      const yaw = yield* Node.state(0)
      yield* Input.map(Pad, ({ MoveX, MoveY }) => Effect.map(yaw.get, yaw => {
        const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
        return { MoveX: x, MoveY: y }
      }))
      return { yaw: yaw.get, turn: yaw.set }
    })
  }) {}
  
  yield* Seat.each("Cameras", HeroCamera, { in: match })
  ```
  
  The other machines, a recording and a rollback hold the turned stick, so nobody else has to know where the camera points. [The input guide](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera) shows a whole page, and when to send the angle instead.
- 3138662: A player who joins gets the meshes that handlers made ahead of the match, in packets of 16 KiB. Before, they were in the one packet that starts a match, so 50,000 triangles did not fit and nobody got in.
  
  - The nearest meshes come first. The match goes on meanwhile, and the player has a place in it but is not in it until everything is there.
  - While they come, `match.link` is `connecting` with `loading: { got, of }`, in bytes.
  - A page that comes back into the same match gets only what it does not have from before.
  - A machine that cannot get all of it is `refused` with the new reason `geometry`, and `detail` says why. A `switch` over the reasons needs a case for it.
  
  The state itself is still one packet.
  
  **Breaking:** peers speak wire version 25, so update pages and servers together.
- b23e9aa: A match holds a mesh by its name. The triangles are no longer in the state, the checkpoints and the fingerprints.
  
  | 50 crates on 50,000 triangles | Before | Now |
  | --- | --- | --- |
  | Size of a checkpoint | 2.47 MB | 0.06 MB |
  | Time to save it | 16.9 ms | 1.5 ms |
  | Time of its fingerprint | 40 ms | 2.9 ms |
  
  - `make` gives a mesh again when a save is loaded or a player joins, so nothing of it is saved or sent. A mesh that a handler made comes along once, with a checkpoint or a recording, and to a player who joins.
  - Two meshes with the same numbers have the same name, and the solver keeps one shape for both, also after a load.
  
  **Breaking:**
  
  - `Shape.Mesh` has `kind`, its name, `min` and `max` in place of `vertices` and `triangles`. `Shape.read` returns the numbers as before.
  - A mesh that did not come from `Shape.mesh`, such as one from `JSON.parse`, is refused. Store the numbers of `Shape.read` and call `Shape.mesh` with them.
  - A message that holds a mesh is refused where it is sent. Send a name or a number, and look the mesh up.
  - Checkpoints use format 10, recordings format 15 and peers speak wire version 25. Earlier saves, recordings and clients are refused.
- 9a27dc3: What a player does with data, such as playing a card, is a `Message.player`. It is declared beside the other messages, and a game lists it in `accepts`:
  
  ```ts
  class Play extends Message.player("Table.Play", { card: Schema.String }) {}
  
  yield* Node.connect(Node.told(Play), ({ card }) => cards.remove(card)) // In the branch of a player
  yield* Node.connect(Player.anyone.told(Play), ({ by, data }) => log(by, data.card)) // Everybody's
  h.button.on("click", new Play({ card })).children(card) // In a view
  Node.simulation(Table, { input: [Pad], accepts: [Play] })
  ```
  
  It goes with the input of its tick as before: recorded, predicted, rolled back, and heard once. `Seat.tell` sends one from a node of the page, `Input.capture([Play])` holds one back, `Player.drive` lets a bot send some, and `story.tell` and `session.tell` send one in a test or a tool.
  
  **Breaking**
  
  - `Input.choice` is gone. Declare a `Message.player`. With the old ID as its tag, such as `"Cards.Play"`, recordings from before still play.
  - `Input.pressed`, `Input.press`, `story.press` and `Input.drive` are for buttons and axes only. `Player.anyone.pressed` and `Seat.anyone.pressed` bring `{ by }`, because a press has no data.
  - A node of the page hears no messages. A view calls a method of the node, as in `h.button.on("click", hand.play(card))`.
  - `choice` and `maxChoices` of `Property` are `message` and `maxMessages`, and `chosen` of a `Property.Turn` is `told`.
  - The types `Input.Choices`, `Input.DataOf`, `Input.Chosen`, `Input.Declared`, `Input.Captures` and `Input.Pressed` are gone.
- 8ee1b7f: A behavior tree is part of a node now, and its tasks are Effects. A task moves the body of its node, changes its state and asks for the nodes above, so the `board` and the `input` of a tree are gone.
  
  ```ts
  class Guard extends Node.Service<Guard>()("Guard", {
    make: Effect.gen(function*() {
      const alarmed = yield* Node.state(false)
      const mind = yield* Behavior.make(Behavior.priority(
        Behavior.when(alarmed.get, Behavior.action("Hide", hide)),
        Behavior.sequence(Behavior.action("Walk", walk), Behavior.wait("Look", "2 seconds"))
      ))
      return { doing: mind.active, alarm: alarmed.set(true) }
    })
  }) {}
  ```
  
  The node goes through its tree on every tick by itself. A tree has the time of its node: `Behavior.wait`, the seconds of an action and `mind.elapsed` read its clock, so a `Node.timeScale` of 0 makes the tree stand still. `{ turn }` says in which ticks it thinks, and its waits still take as long as they say. `Behavior.ensuring` runs an Effect when a task is over, also when it was interrupted. Times are durations in place of ticks. `Behavior.tree` and `invert` are gone, and behavior trees no longer run in the systems of an ECS world. [The upgrade guide](https://arcadekit.dev/guides/migration/#behavior-trees) lists each old name beside its replacement.
- af56f2c: Statecharts, timelines and abilities are now part of a node. It saves them, moves them on and rolls them back by itself, so nothing has to be stepped.
  
  `Mode.make` gives a node modes. What a mode declares is there only while it is on: its state, children, timers and handlers, what it captures, and on a page what it draws, loads and forks.
  
  ```ts
  import { Effect } from "effect"
  import { Input, Mode, Node } from "arcadekit"
  
  const Senses = Input.actions("Senses", { Seen: Input.button() })
  
  class Guard extends Node.Service<Guard>()("Guard", {
    make: Effect.gen(function*() {
      const x = yield* Node.state(0)
      const mood = yield* Mode.make<{ Calm: void; Chase: { readonly speed: number } }>()("Mood", "Calm", mood => ({
        Calm: Node.connect(Input.pressed(Senses.Seen), () => mood.go("Chase", { speed: 3 })),
        Chase: Effect.fn(function*({ speed }) {
          yield* Node.process(x.update(x => x + speed))
          yield* Node.after("2 seconds", mood.go("Calm"))
        })
      }))
      return { mood: mood.now, x: x.get }
    })
  }) {}
  ```
  
  - **Statecharts.** Replace `Statechart.make` from `arcadekit/ai` with `Mode.make` from `arcadekit`. A transition is `mood.go(…)` in a handler or a timer of the mode, and a child state is a `Mode.make` in the body of its parent.
  - **Timelines.** Replace `Timeline.define` with `yield* Timeline.make({ from, play })`, `Tween.to` in it with `Timeline.to`, and a cue with `Timeline.call(effect)`. Remove the calls to `advance` and `sample`. `entrance.values.x` is smooth between two ticks. Times are durations such as `"400 millis"`.
  - **Tweens.** `Tween.make(0)` is a value that glides from where it is to where it is sent. `Tween.sample` stays.
  - **Abilities.** Replace `Ability.define` with `yield* Ability.make<{ Storm: void }>()("Spells", { pools, groups }, …)`. `windup`, `channel` and `recovery` become a `cast`, which is a timeline, and a pulse becomes a `Timeline.call` in it. `cast` is an Effect that fails with an `Ability.Refusal`.
  
  The [upgrade guide](https://arcadekit.dev/guides/migration/#modes-timelines-and-abilities) lists every name.
- 07de725: `Tween` and `Timeline` have sine, expo, back, elastic and bounce curves, each with an `in`, an `out` and an `inOut`, such as `"outBack"`. They are those of [easings.net](https://easings.net), with the same bits in every browser. [Tweens and timelines](https://arcadekit.dev/guides/timeline/) says when to use which.
- f3fd273: Optionally split a transport into scoped, ordered endpoints with a bounded handshake and per-route backpressure. Existing hosts still accept raw connections.
- c3bd0dc: A node finds the nearest one of a class without physics. Call `Spatial2D.member` in the class that is looked for, and `Spatial2D.nearest` in the node that looks.
  
  ```ts
  yield* Spatial2D.member({ radius: 8 }) // in `make` of an enemy
  const target = yield* Spatial2D.nearest(Enemy, { within: 150 }) // in a handler of a turret
  ```
  
  The answer is an `Option` with the `node`, its `part`, its `pose` and the `distance` to its edge, as of the last tick. It is the same whichever node moves first, after a rollback and from a checkpoint. `Spatial3D` has both functions for nodes in space.
- c3bd0dc: `Level.add` adds a node for each object of a map, where the editor put it and with its rotation. Every object type needs a handler, or the word `"marker"`.
  
  ```ts
  const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })
  
  yield* Level.add(map, {
    Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
    Start: "marker"
  })
  ```
  
  `Level.world` streams a world in sections around the players. The library asks for the maps, loads them on the authority and keeps a node for each section that is near.
  
  ```ts
  const Land = Level.world("Land", Cave, { mine: { bounds, map: Level.asset(Cave, "tiled", "/land/mine.tmj") } })
  
  // In `make` of the game
  const sections = yield* Land.stream("Sections", Section, { around })
  
  const Game = Node.simulation(World, { emits: [Land.Wanted], accepts: [Land.Arrived] })
  Room.open(Game, { name: "land", policies: [Land.load(Game)] })
  ```
  
  What an authority tells a game is now spread over several ticks when one packet cannot hold it. It ended the match before.
  
  **Breaking:** `Partition` and `Region` are gone, and `Level.world` takes their place. `Level.define` takes the tile layers of the map in `tiles`. A map with another tile layer does not load, and `Level.tileAt` takes only those names. An object ID with a slash or a leading `#` cannot name a node, so it is an error of the import as well. [Migration](https://arcadekit.dev/guides/migration/#levels) lists the changes.
- 8fc1bc3: `UI.cursor` is the cursor of a menu in HTML. Keys, a gamepad, a mouse, a finger, Tab and a screen reader all use the same one:
  
  ```ts
  const menu = yield* UI.cursor(["play", "options"])
  yield* Node.connect(menu.chosen, ({ id }) => app.go(id))
  
  h.button.attrs(h.item(menu, "play")).children("Play") // In the view
  ```
  
  - `UI.Keys` move it, so give `UI.DefaultKeys` or a table of your own to `Input.layer`. The newest menu has these keys, and the game behind it does not.
  - An item by itself is a row. `[["low", "mid", "high"], "back"]` is a row of three and a row of one. Left and Right go along a row of several, and tell `turned` on a row of one.
  - `moved` tells where it went, for a sound or a preview. This is also told when an item goes away while the cursor is at it.
  - The element at the cursor has `data-cursor` for its style, and the focus of the browser.
  - The page logs a warning when the cursor stays at an item that the view forgot.
  
  [Build a menu](https://arcadekit.dev/guides/ui/#build-a-menu) has an example, and says how to test one.
  
  **Breaking:** `Focus` of `arcadekit/accessibility` is gone. Use `UI.cursor` in place of `Focus.group`. Rows take the place of `columns`, `go` and `choose` that of `move`, and the page reads the gamepad. `Home` and `End` do nothing now. In a language that reads from the right, [turn the rows round](https://arcadekit.dev/guides/accessibility/).
- 9a27dc3: A direction is one action again:
  
  ```ts
  const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.15 }) })
  const WalkKeys = Input.bind(Walk, {
    Move: {
      x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
      y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
    }
  })
  
  const { Move } = yield* Input.read(Walk) // { x, y }, never longer than 1
  h.div.class("stick").attrs(h.hold(Walk.Move)) // A stick for a thumb
  ```
  
  - Two keys at once are no faster than one, and neither is a player who sends more than their keys could.
  - The dead zone is round. A stick that rests beside its center does not bend the way of a key.
  - `Input.map`, `Input.drive`, `Input.capture`, a system of `World`, `Story.hold` and `UI.control` take a vector as `{ x, y }`.
  - Of `Player.anyone` it is the longest one.
  
  On the network, in a recording and in a saved binding a vector is two axes, `Walk.Move.x` and `Walk.Move.y`, so no format changes. Both are actions of their own for `keys.change`. A game that moves from two axes to a vector gives them new names there, so its old recordings and the keys that players saved for those two axes no longer match. See [reading a direction](https://arcadekit.dev/guides/input/#read-a-direction).
- a0c9d61: A room confirms the ticks of a match, and each page runs the whole match. A game with something to hide, such as a hand of cards or a fog of war, gives its room `shows`. Each page then gets a view of the match and nothing else of it.
  
  ```ts
  const TableView = Replica.define({
    name: "Table", version: 1, accepts: [Play],
    shared: Schema.Int,
    owner: Schema.Array(Schema.String)
  })
  const dealt = TableView.project(CardGame, { shared: …, owner: … })
  
  Room.open(CardGame, { name: "table-1", shows: dealt })
  Replica.watch("Table", TableView, { at: Session.room("table-1") })
  ```
  
  - **`arcadekit/replication` stands on its own.** The rest of the library does not know it, and a game that does not import it loads none of it.
  - **`Replica.watch`** takes the view for a room, and the projection also for a match at home, so one screen serves practice and a room.
  - **`match.view`** in the branch of a seat is what that player may know, so several people at one machine each see their own part.
  
  **Breaking**
  
  - `Session.replica` is `Replica.watch`, and `messages` of `Replica.define` is `accepts`.
  - The packets of a view are protocol 4. A page that is shown a match has to tick at the rate of its room.
  - A transport of your own has to keep the order of its packets, lose none, and carry a `Uint8Array` as well as text.
  - Peers speak wire version 25, so update pages and servers together.
- 9a27dc3: A pointer belongs to what it goes down on, until it lifts. A click on a button of the page no longer presses an action of `Input.pointerDown()` as well:
  
  ```ts
  const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space"), Input.pointerDown()] })
  h.button.on("click", Pad.Boost).children("Boost") // One click is one press, where it was two
  ```
  
  `Input.pointerDown()` and `Input.wheel()` now hear what `Browser.surface` draws, and HTML keeps its own clicks and wheel turns. Before, they heard the whole mounted element.
  
  - **A page without a surface**: replace `Input.pointerDown()` with `.on("click", Pad.Boost)` in a view. The console says so the first time a click does nothing there.
  - **HTML over a surface** takes the pointer, also where it is transparent. Give a HUD that covers the game `pointer-events: none`, and its buttons `pointer-events: auto`.
  - **A `<canvas>` of your own** in an HTML view belongs to the page, like any other element.
  - **A drag** stays with what it began on. A press that begins on a button or beside the game does not reach the game.
  - **An element around a surface** with `.on("click", …)` does not hear clicks on the surface while an action listens to `Input.pointerDown()`.
  
  The [input guide](https://arcadekit.dev/guides/input/#which-clicks-the-game-hears) has the whole rule. Recordings, saved bindings and the network format stay the same.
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
- f911937: There is one way to open a match on a page, one way to run it on a server, and one way to ask for controls. The old ones are gone, without an alias. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.
  
  | Gone | Now |
  | --- | --- |
  | `Session.local`, `Session.online` | `Session.add(name, Game, { at })` with `Session.here` or `Session.room`, and `Session.run(Game, options)` without a page |
  | `Session.replica` | `Replica.watch(name, View, { at })` of `arcadekit/replication` |
  | `SessionHost`, `join` of a `Session.Transport`, `signature` | `Room`, `connect`, and `version` of `Node.simulation` |
  | `Node.players`, `Node.joined`, `Node.left` | `Player.all`, `Player.joined`, `Player.left` and `Player.each` |
  | `Node.input`, `Node.pressed`, `Node.press`, `Node.capture` | `Input.read`, `Input.pressed`, `Input.press` and `Input.capture` in the branch of a player or a seat, or the same of `Player.of`, `Player.anyone`, `Seat.of` and `Seat.anyone` |
  | `actions` of `Browser.run`, `Browser.attach` and `Story.run` | `Input.layer` |
  | `Input.Bindings` | `Input.bindings` |
  | `Input.press()` as the source of a button | `Input.pointerDown()`. `Input.press(Pad.Boost)` presses a button from the page |
  | `Input.read` and `Input.pressed` of a frame | `frame.actions[Pad.Boost.id]` |
  | `input` of `Session.add` | `Input.map` in the branch of a seat |
  | `match.seats` | `match.mine` |
  
  Peers speak wire version 25, so update pages and servers together.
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
- fe83f91: A 2D body can have any outline. `Shape.polygon` takes its points, in either direction, and it may have notches. So a slope, a row of hills or an L is one body, and nothing catches on a seam in such ground. Areas, `slide` and the queries take a polygon too.
  
  ```ts
  const slope = Body.fixed({ shape: Shape.polygon([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }]) })
  ```
  
  An outline has 3 to 1,024 points and may not cross or touch itself. The error names the points that are wrong. A polygon with notches is cut into convex pieces, and each costs about as much as a box.
  
  `Shape.Shape` of `arcadekit/physics/2d` has a new kind, `"polygon"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it. Old saves load.
- e2983c9: Web Audio nodes of your own can play into a bus. `WebAudio.layer` also provides `WebAudio.Device`, with the `AudioContext` and a node to connect to. A synthesiser, a voice chat or a deck that bends the speed of a song then gets the gain, the mixes and the effects of its bus. Before, it went to `context.destination` and missed them all.
  
  ```ts
  const { context, input } = yield* WebAudio.Device
  new OscillatorNode(context).connect(yield* input(music))
  ```
  
  Each `input` is a node of its own, which fades out with the scope or the node that asked for it. `Audio.silent` has no `WebAudio.Device`, so keep such nodes in a service that a test can replace. [Play audio nodes of your own](https://arcadekit.dev/guides/audio/#play-audio-nodes-of-your-own) shows how.
- 3863f2a: `Particles.make` and `Particles3D.make` have `id(index)`, a number that a particle keeps for as long as it lives. Its index changes when another particle is gone, so use the number to know a particle again.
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
- a09ab48: The players of an online match can pause it together. `frozen` on `Session.add` asks the room for a pause, and the room allows it with `pause`:
  
  ```ts
  // The page
  yield* Session.add("Race", TrackGame, { at: Session.room("practice"), frozen: menuOpen.get })
  
  // The server: each player may use 30 seconds over the whole match
  Room.open(TrackGame, { name: "practice", pause: { seconds: 30 } })
  ```
  
  Every machine stops at the same tick. Timers, processes, systems and recordings do not notice the pause. `paused` on the link of the match holds the player who paused and the seconds left. The match goes on when that player lets go, leaves or has used up the allowance. A room without `pause` never stops.
- e1c2b92: A game can pause itself when the player leaves the page:
  
  ```ts
  yield* Node.connect(Browser.away, () => phase.go("Pause"))
  ```
  
  - `Browser.away` is told when the player opens another tab, minimizes the window or goes to another window. A match that is `frozen` by it stands still in the same tick, and so does a match in a room that allows pauses.
  - `Browser.visible` and `Browser.focused` say whether the player sees the page and whether it has the focus.
  - `story.show("hidden")` puts another tab in front of the page in a test. `"visible"` is another window, and `"focused"` brings the player back.
  
  A page that gets hidden now runs two last ticks before its clock stops, so that its nodes hear of it. Before, it ran none.
- 3cbe0de: Describe physics with the core and provide the solver once, as a layer. `Session.run` and `Story.simulate` are now Effects.
  
  **Physics.** Make a node a body with `Body2D.make`, or pass `Physics2D.define(options)` to `World.define` for the bodies of an ECS world. Neither names a solver, so games and views are plain values at the top of a module. A game with physics requires `Physics2D.Engine` or `Physics3D.Engine` from the program that runs it. Provide `Jolt2D.layer` or `Jolt3D.layer` there. A program that forgets the layer does not compile.
  
  ```ts
  class Ball extends Node.Service<Ball>()("Ball", {
    make: Effect.gen(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 3 })
      return { pose: body.pose.get }
    })
  }) {}
  
  const program = Effect.gen(function*() {
    const session = yield* Session.run(Node.simulation(Ball))
    yield* session.tick()
  }).pipe(Effect.provide(Jolt2D.layer))
  ```
  
  To move a game with physics:
  
  1. Replace `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`.
  2. Move the game and its views to the top of the module.
  3. Replace `Rapier2D.layer(options)` and `physics.layer` with `Jolt2D.layer` from `@arcadekit/jolt/2d`, which takes no options.
  4. Rename `"Rapier2D"` to `"Physics2D"` in the `before` and `after` of your systems.
  5. Rename the type `Physics2D.Integration` to `Physics2D.Definition`.
  
  The same steps apply to 3D, with `Jolt3D.layer` from `@arcadekit/jolt/3d`. `Physics.withContacts` and `Physics.withDiagnostics` are gone. `Physics2D.Engine` is now the contract that a solver implements, so a layer of your own can replace Jolt.
  
  **Sessions and stories.** This change is for every game. `Session.run(game)` and `Story.simulate(game)` return an Effect that opens the session or the story. Write `yield*` before the call, and turn a plain `it` test into `it.effect`. In a script with no Effect program, use `Effect.runSync(Story.simulate(game))`. The story you get stays synchronous. `Session.run` now fails with `Session.InvalidCheckpoint` for a bad `resume` or `checkpoint`. It used to throw.
- c8f6c6c: There is one way to draw a game: nodes of the page that draw themselves, shown by a `Browser.surface` or a `Browser.game`. The views that ran for a class of nodes on every frame are gone:
  
  - `Canvas.node`, `Pixi.node` and `Three.node`, and the `node` of what `configure` returned. `Browser.node`, the view in HTML, stays.
  - `Renderer.define`. A renderer of your own is [a Layer for `Draw2D.Renderer2D`](https://arcadekit.dev/guides/renderers/#draw-by-hand).
  - `paint` of a `Story.simulate`. Paint the surface of a page with `Story.run`.
  
  [Migration](https://arcadekit.dev/guides/migration/#from-canvasnode-to-nodes-that-draw) maps each part of such a view to what a node does.
  
  `Browser.run` now fails with the `Asset.LoadError` when a node draws a picture of `Node.load` that could not be loaded. Before, it stopped as if the drawing had a bug.
- f911937: One screen plays at home and in a room, and several people at one machine can play online together.
  
  ```ts
  class Arena extends Node.Service<Arena>()("Arena", {
    make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
      const playing = yield* Node.state<readonly Seat.Id[]>([Seat.first])
      const match = yield* Session.add("Match", Race, { at, playing: playing.get })
      yield* Seat.follow(Car, Hud, { in: match })
      return { match, sit: playing.set }
    })
  }) {}
  
  Session.here({ seed: 7, fill: 4 })
  Session.room("harbor", { pass: { token } })
  ```
  
  - **`Session.add(name, Game, { at, props, playing, frozen })`** takes the game itself. `at` is `Session.here(…)` or `Session.room(…)`, which are plain JSON. Only a match that may be in a room needs a `Session.Transport`.
  - **`playing`** says which seats play, at home and in a room. It can change during the match. A seat that joins gets a new player, and the player of one that stops leaves.
  - **`Session.run(Game, { people, fill, seed, resume, policies, record })`** runs a match without a page.
  - The players at one machine use up their pause allowance together.
  
  `Session.local` and `Session.online` are gone, and `Session.replica` is `Replica.watch` of `arcadekit/replication`.
  
  What changed for a page and a host that exist:
  
  - `match.players` is a list of `{ id, slot, here }`, and `match.mine` has the seats of this machine with their players.
  - A link that was `rejected` is `refused`. So is a peer of another game or version, which was `lost`. `reason` is `full`, `denied`, `version`, `game`, `closed` or `checkpoint`, and `detail` is a sentence. A transport says it with `Session.Refused`.
  - The formats of the session changed, so update pages and servers together.
- f911937: A tick now takes one record: who is in the match, a frame for each of them, and what the authority says. A slot and an id belong to one player for as long as they play.
  
  **Players keep their slot.** `Player.all` lists everybody with their `id`, their `slot` and `here`. A slot is the lowest place that was free when the player joined, and it stays when somebody else leaves. Before, a game had to use the place in `Node.players`. When the first of two players left and a third joined, two cars ended in the same lane.
  
  ```ts
  const colours = Effect.map(Player.all, all => all.map(({ slot }) => palette[slot]))
  ```
  
  **A room uses each id once.** The id of a player who left used to go to the next one. A room now counts up.
  
  **The rules know whose link is down.** `here` is `false` for a player while no link speaks for them. It enters with the tick, so every machine and every replay sees it change in the same one. `story.drop(player)` and `story.back(player)` do the same in a test.
  
  **A game says how it is played.** `Node.simulation` takes `players`, `rate` and `version`. A session refuses more players than `players`, a clock other than `rate`, and a peer whose game has another `version`. The `version` takes the place of the `signature`, which is gone.
  
  **What the authority says is no longer in the frame of a player.** Edit your code where it uses one of these:
  
  - `authority` is gone from the options of a host and of `Session.run`. Delete it.
  - A frame has no `messages`. Send with a policy, with `room.tell(message)`, or with `session.submit(message)` in `Session.run`.
  - A recording has `players` in place of `roster`, `told` in the ticks where the authority said something, and no `authority`.
  
  Checkpoints now use format 10, recordings format 15 and the wire version 25. Earlier saves, recordings and clients are refused.
- f911937: `Room` runs a match on a server. It knows who somebody is, keeps their place while their link is down, and says no with a reason.
  
  ```ts
  const room = yield* Room.open(Race, { name: "harbor", fill: 4, grace: 30 })
  yield* Effect.forkScoped(Room.pace(room))
  
  // For each link
  const caller = yield* Room.greet(link)
  yield* room.admit(caller, { key: account, players: 2 })
  ```
  
  - **`Room.greet(link)`** reads what a machine wants to play, with how many people, and its `pass`. **`caller.refuse(reason)`** says no.
  - **`room.admit(caller, { key, players, wait })`** lets it in and serves it until its link ends. The same `key` gets the same players back within the `grace`, and a newer link takes the place of an older one. With `wait`, the machine watches a full match until there is a place.
  - **`Room.open`** takes `fill`, which keeps a number of players in the match, `reserve`, which keeps the places of a lobby by slot, and `resume`, which goes on from `room.save` with everybody's players.
  - **`caller.game` and `caller.props`** say what the page would open the match with. A server can open the right match for its first player with them. They come from a client, so validate them.
  - **`room.members`, `room.read`, `room.tell`, `room.drop`** and `room.recording` are for the server around it.
  
  **A page gives the link and nothing else.** `Session.Transport` takes `connect`, and the library writes the first messages:
  
  ```ts
  Layer.succeed(Session.Transport, { connect: room => Transport.connect("wss://example.com/" + room) })
  ```
  
  `SessionHost` is gone, and so is `join` of a transport. `Rooms` of `arcadekit/rooms`, the directory of lobbies, is gone as well. Your server keeps its own list of lobbies and opens a `Room` for each match that starts, as [the guide](https://arcadekit.dev/guides/rooms/) shows. `SessionAuth` stays.
  
  What changed for code that exists:
  
  - A page takes the `maxPrediction` of the room. It used to assume 12 and was refused by a host with another one.
  - The far end of `Transport.pair` and of `TestNetwork.pair` still receives what was sent before the link was closed, and then learns of the close. It used to lose those packets.
  - A client that finds its link closed reads what had arrived before it fails, so it knows why it was refused.
- 6ada15c: Let several development tools watch one game at once. The inspector and any number of `Profiler.attach` can follow the same page or session. Each sees every tick, and one that stops leaves the others measuring. `Profiler.attach` fails with `Profiler.Unavailable` only when `maxTicks` is not a positive whole number.
  
  **Breaking:** `watch` of a `Session.Running`, of the page of a `Browser.Handle` and of its `Browser.Clock` adds a listener and returns the function that takes it out again. It used to hold one listener, and `undefined` took that out.
  
  | Before | Now |
  | --- | --- |
  | `handle.clock.watch(listener)` and later `handle.clock.watch(undefined)` | `const stop = handle.clock.watch(listener)` and later `stop()` |
  | An error when a second tool watches | Every tool hears the same ticks and frames |
- c99560e: `Draw2D.shader({ name, uniforms, reach, fragment })` defines a shader of your own in GLSL, for a white flash, an outline or a dissolve. `Draw2D.Image`, `Draw2D.Sprite` and `Draw2D.AnimatedSprite` take it as `shader`, with its numbers. It looks the same with every renderer, also on a 2D canvas and with one of your own, because Arcadekit runs it on a hidden WebGL 2 canvas and gives the renderer the picture. Without WebGL 2 a sprite is drawn without its shader.
- f245b2f: `Noise.simplex` and `Noise.value` of `arcadekit/math` give smooth random numbers for ground, clouds, caves and shakes. They take a seed, a pattern and a place in one, two or three dimensions. `size` is the distance from one hilltop to the next, and `octaves` adds detail. The same seed gives the same bits on every machine, so a checkpoint holds the seed and not the ground. [Smooth random numbers](https://arcadekit.dev/guides/math/#smooth-random-numbers) shows how.
- fe83f91: A 3D body can be any convex solid. `Shape.hull` takes 4 to 256 points, such as the corners of a rock, a wedge or a wing. Bodies, areas, `slide` and the queries take a hull, and a compound takes hulls as parts.
  
  ```ts
  const rock = Body.dynamic({ shape: Shape.hull(corners), density: 2.5 })
  ```
  
  A hull must be at least 1/100 as thick as it is long.
  
  `Shape.Shape` of `arcadekit/physics/3d` has a new kind, `"hull"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it.
- 0e39621: Sound is a part of the page. A node says what is heard, as it says what is seen, and nothing has to hold a voice, move it or stop it.
  
  ```ts
  const music = Audio.bus("music", { gain: 0.6 }), effects = Audio.bus("effects", { maxVoices: 12 })
  
  yield* Audio.Sound.add("Music", { clip: Sounds.drive, loop: true, bus: music, fade: "1 second" })
  yield* Audio.cue(match.heard(Boosted), Sounds.boost, { bus: effects })
  ```
  
  - `Audio.Sound` is for what goes on. It is heard while its node is there, so two modes with a track each crossfade. `playing`, `gain`, `rate`, `lowpass` and `pan` can follow the state of the page.
  - `Audio.cue` is for what happens. It plays a clip each time a signal is told, and takes only signals that no rollback takes back.
  - `from: Audio.point2D()` and `Audio.point3D()` let a sound come from where its node is. The camera hears, or a node with `Audio.ears2D` or `Audio.ears3D`.
  - `Audio.bus` declares a bus as a constant, with a compressor, a reverb, a filter and sends to other buses. `Audio.mix` changes one for as long as a node is there, such as a pause menu that muffles the music.
  - `Audio.inStep` keeps the layers of one piece of music on the same sample, also one that comes later.
  - `WebAudio.layer` unlocks the device with the first gesture and stands still while the page is hidden. Time stands still for a sound until then, so music is heard from its first sample.
  - `Audio.silent` goes by the ticks of the page, so a test hears the same every time.
  
  **Breaking:** `Audio.play`, `Audio.stream` with options, `Audio.music`, `Audio.playTogether`, `Audio.listener`, `Audio.duck`, `Audio.snapshot`, `Audio.unlock`, `Audio.suspend`, `Audio.make`, `WebAudio.make`, `WebAudio.unlockOn` and `WebAudio.pauseWhileHidden` are gone, and so are buses by name. [Migration](https://arcadekit.dev/guides/migration/#sound) lists each old name beside its replacement.
- dbcaa8c: `accelerate` of `Scalar`, `Vec2` and `Vec3` speeds up, brakes and turns a velocity in times that you set, such as full speed in 0.2 seconds. A grip makes all of it slower, for ice. It gives the same result at any tick rate. `moveTowards` goes at an even rate and stops on its target, `Scalar.moveTowardsAngle` does so for an angle, and `clampLength` keeps a vector no longer than a limit. [Speed up and slow down](https://arcadekit.dev/guides/math/#speed-up-and-slow-down) shows how.
- c9f6824: The `make` of a node fails when it reads or changes the state of another node:
  
  ```
  NodeStateError: Cannot read external state during make.
  
    Node:       Match/Bullets/# (Bullet)
    Reading:    damage of Match/Player (Shooter)
  
    make may run again during loading, joining or rollback.
    Reading another node's state here can produce different
    results each time the node is instantiated.
  
    To remember the value at spawn:
      Pass it as a prop when Bullets spawns it: spawn({ damage }).
  
    To follow the current value:
      Read damage inside a handler instead.
  ```
  
  Until now such a node could be another one after a load, a join or a rollback, and two machines could go apart without an error.
  
  - The stack of the error starts at the line that reads, so a test runner shows that line.
  - `make` may still read its own state, its children and the members that it spawns itself.
  - `Session.TickFailed` has a message and the stack of what failed, where it had neither.
  
  **Breaking:** pass what was true at the spawn as a prop, as `bullets.spawn({ damage: yield* player.damage })`, and read what is true now in a handler, such as `Node.process`. The same goes for changes: do them in the handler that spawns.
- 39acdae: A path on a grid can be straight lines for a unit with a size. Pass its radius, in cells, as the last argument of `Nav.start`, `Nav.findPath` or `Nav.walkable`. The path then has room for the whole unit, and it can start between two cells, so a unit can ask again on its way.
  
  ```ts
  const route = Nav.findPath(map, guard.position, Vec2.make(5, 2), { radius: 0.4 })
  ```
  
  A line never costs more than the cells it replaces. With a unit, `cost` is the length of the path times the cost of the ground under it. Without one, a path lists every cell as before. A mesh takes no unit, because its polygons leave the room. Old saves load.
- 6ad1d65: `Browser.run` keeps only the keys a seat drives an action with from the browser. It used to keep Tab, Space, Backspace and the arrows on every page, so Tab could not reach a button. The host follows rebinding. `swallow` still replaces the list.
  
  A button, link or `<summary>` reached with the keyboard now keeps Space and Enter, and the game does not hear them. After a click, those keys go to the game when it binds them and no longer press the button as well.
  
  Arrow keys scroll the page again in a game that does not bind them. Pass `swallow` with the keys to keep if your page reads them itself.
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
  
  `Pixi`, `Three` and `Gpu` measure it, a few frames behind. It is undefined where that is not possible: on a `Canvas`, for `Pixi` and `Three` in a browser without `EXT_disjoint_timer_query_webgl2`, which only Chrome, Edge and Opera on a desktop have, and until the first result is in.
  
  WebGL runs one timer at once. If you open a `TIME_ELAPSED_EXT` query of your own in the `beforeRender` of `Pixi` or `Three`, open it around the whole draw instead, and the adapter leaves that draw alone.
  
  The device of a renderer of your own can offer `gpuCost()` to do the same.
- 1e1cad9: `Node.timeScale(scale)` says how fast time goes for a node and all below it, for hit stop, slow motion and a pause of a part. It takes a number or an Effect that is asked at the start of each tick, and 0 stands still. Timers, timelines, tweens, abilities, behavior trees, animations, bodies and `Node.delta` follow, and scales multiply down the tree. `Node.unscaled` declares something that goes with the time around the node, such as the timer that ends a hit stop. [Slow motion, hit stop and pause](https://arcadekit.dev/guides/time-scale/) shows how.
  
  A game without a time scale plays as before, and its saves still load. `Node.process` that moves a fixed step on every tick does not slow down. Multiply a speed per second by `Node.delta`.
  
  A physics engine of your own finds the new optional `pace` on each row. Until it uses that, a body with a time scale has the wrong gravity and damping. [Write a solver](https://arcadekit.dev/guides/physics2d/#write-a-solver) says what to do with it.
- c3bd0dc: **Breaking:** `Transform2D` and `Transform3D` are in `arcadekit/ecs`, beside the components and relations they are made of. Import them from there. Their names, functions and saved form are the same, so saves and recordings load as before.
- 6640142: Units that move at the same time can steer around each other. Declare `Avoidance.unit({ radius })` from `arcadekit/navigation` in `make`. Then ask it for a velocity in each tick, and move the node by that.
  
  ```ts
  const unit = yield* Avoidance.unit({ radius: 0.4 })
  // In a process:
  const step = yield* unit.follow(route.path, { speed: 3, map })
  ```
  
  `follow` goes along a path of `Nav` and says when the unit has arrived or is `lost`. `steer` takes a wanted velocity instead. Units that all ask do not overlap and enter no wall of the map. A node that declares a unit and never asks, such as a player, gives way to nobody, and the others go around it. It works for places in 2D and 3D and for bodies, in every order of the nodes, and through checkpoints and rollbacks.
- 2c6c56c: A checkpoint holds the `version` of the game that saved it, and so does every recording. A game of another version refuses both, and the error says which two versions they are. Before this, `Room.open` with `resume` went on with a match that was saved by other rules, though its documentation said that it would not.
  
  Raise the `version` of `Node.simulation` when you change the rules. A match that was saved before the change does not go on after it.
- 75ab8bb: Two browsers can play one match over WebRTC, without a server. One player's page opens the room and the link to it, with `Transport.invite`. The other page joins with `Transport.accept`:
  
  ```ts
  // In the page that hosts
  const guest = yield* Transport.invite(invite => sendAndWaitForReply(invite), { iceServers })
  yield* room.admit(yield* Room.greet(guest), { players: 1 })
  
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
- 7409826: A press says when it was. `Input.pressed` brings `ago`, how many seconds before the end of this tick that was, for a game that judges the moment:
  
  ```ts
  yield* Node.connect(Input.pressed(Drum.Hit), ({ ago }) => judge(ago))
  ```
  
  - A key, a pointer, a gamepad button and `h.hold` say when they went down. A click says when the finger lifted. A press that no device made says 0.
  - `ago` is below 0 for a press after the end of the tick, because the display was behind.
  - It is part of the input, so a recording, a rollback and every machine of a match have it. A press that comes late to a room is so much longer ago.
  - `story.press(player, Drum.Hit, 0.004)` says it in a test. `Tick.driver` tells when its steps were `due`, and `handle.tickAt(due)` runs a page with that.
  - While a gamepad is connected, the page reads it every 4 ms.
  
  [Judge when a button was pressed](https://arcadekit.dev/guides/input/#judge-when-a-button-was-pressed) has an example.
  
  **Breaking:** peers speak wire version 25, so update the server and its pages together.
- e948c9b: An `Audio.Sound` says where it is as the player hears it, with the delay of the speakers taken off. Draw notes, subtitles and mouths with it, and judge a press by what was heard when the key went down:
  
  ```ts
  const song = yield* Audio.Sound.add("Song", { clip })
  yield* Draw2D.Rect.add("Note", { y: Effect.map(song.position(), at => (at - note) * 400), x: 0, width: 40, height: 10 })
  yield* Node.connect(Seat.anyone.pressed(Guitar.Strum), ({ ago }) => Effect.flatMap(song.position(ago), judge))
  ```
  
  - `heard(ago)` of `WebAudio.Device` says the same for audio nodes of your own, as a second of its `context`.
  - `Audio.silent({ latency: "50 millis" })` is a device whose speakers are late, for a test.
  
  [Follow a song or a voice](https://arcadekit.dev/guides/audio/#follow-a-song-or-a-voice) shows how.
- 6a00b80: `arcadekit/commands` and `arcadekit/plugins` are gone, because nodes do the work of both.
  
  **Commands.** Run a request or a stream in a node of the page with `Node.fork`, which ends with its node. Where requests may overlap, make each one a node in a `Node.group`. Call `free()` on the group before `spawn` for what `Command.latest` did. [The page guide](https://arcadekit.dev/guides/page/#decide-what-overlapping-requests-do) has the other rules. Without a page, use `FiberMap` from Effect, which interrupts the older fiber of a key.
  
  **Plugins.** Export a node from a module, and declare what it needs with a `Node.Contract`. A game that lacks it does not compile. Join the components, resources and systems of several modules in `World.define`, and provide their layers where the program runs. `World.define` still refuses a missing system in `after` or `before` and two writers without an order. Nothing checks versions, `owns` or `capabilities` any more, and a world no longer carries the fingerprint of its build, so change its `version` yourself when saved data means something else.

### Patch Changes

- a820fa6: A room holds every axis that a machine sends to its range, from -1 to 1. A changed client could send any number, so a stick at 1000 moved a player 1,000 times as far as a stick at 1. A direction was already read as no longer than 1, and it still is.
- a962bba: A peer can no longer end a hosted match for everyone by sending input that needs more room in a commit than it took in its packet.
  
  - The host measures a frame as it writes it again, not only as it arrived. A peer whose frame is longer than 65,536 characters that way, such as one full of `1e20`, loses its link. A frame that `arcadekit` wrote itself is as long as before.
  - What a late frame pressed is no longer part of the predictions after it, so late frames cannot pile up from tick to tick.
  - The host takes in one late frame per member each tick, over however many links the member sends them.
- bde27ae: A `Draw3D.Camera` with `smoothing` on a node that keeps turning now faces where the node faced that long ago, at any tick rate. It was a little too close before: with 200 milliseconds and a turn of 90 degrees per second it was 17.3 degrees behind at 60 ticks per second, and not 18. Its position was right already.
- 7c2eb97: A tick that changes little of a large model costs less. The engine used to check the whole model against its schema after every tick. Now it checks what the tick changed. The rest passed in an earlier tick and is frozen, so it still fits.
  
  In a duel with a model of 4 kB, everything in a tick except the game's own rules took 43 µs and now takes 14 µs. A rollback that runs 12 ticks again took 540 µs and now takes 174 µs.
  
  The same models are refused as before, with the same errors. A record, a union, a class, a list of plain values and a value with a check of its own are still checked whole when anything in them changes.
- 68d1738: A match on a server keeps going when the system clock is set back. Its clock measured the time between ticks with the wall clock, so a time correction of more than a second, or a virtual machine that resumed, could end every match on a server with a `RangeError`. It now uses the monotonic clock. A clock that is set forward no longer makes the match run several ticks at once.
- 0e39621: A surface that closes no longer draws one more frame on a renderer that is already gone. A display frame that came in while a page closed could still reach it, and `Pixi` and `Three` then had the browser report `INVALID_OPERATION`.
- 80edc72: A game that feeds the cost of its draws to `Quality.adaptive` now gives it the real average. The cost is 0 where nothing was drawn, and those zeros used to count, so the resolution stayed too high.
  
  `sample(0)` is skipped, and your code needs no change. A draw that is too short for the browser's clock reports a cost just above 0, so it still counts.
- 191a35d: `gpuCost` works in Safari and on Apple cards.
  
  - `Pixi` and `Three` measure it in every browser with WebGL 2. In Safari, in Firefox and on phones it was undefined, so `Quality.adaptive` never heard of a slow card there. Those browsers have no timer, so the number can be about 5 ms too high.
  - `Gpu` does not ask an Apple card for timestamps, which can come before the work is done. A compute pass that took 139 ms could read as 0.1 ms, and so could a slow shader.
- 4b82e6f: `gpuCost` no longer drops to about 1 ms on a slow graphics card in Safari, in Firefox and on phones.
  
  `Pixi` and `Three` look every few milliseconds there whether the card is done with a draw. When the page was held up, or the browser told late, a draw could seem to end right after the one before it. It then read as 1 ms even if it took 200 ms, and `Quality.adaptive` heard of a fast card. Draws that wait for each other now share the time that the card worked on them, so `gpuCost` is the average of the last few while the card is behind.
- 73f6015: `Browser.run` and `Browser.drive` log every failure that ends a page, with the chain of its causes. A missing asset and a renderer that the machine does not have used to leave a black page and an empty console under `Effect.runFork`. They are still typed errors for the page to handle.
- 553039a: A node can end itself with `Node.free` in its own `make` again. And when the `make` of a node fails and whoever spawns it catches that, the game goes on as if the node had never been there.
- dce8685: An axis bound to `Input.wheel` counts every notch once in an online session. A client that skipped a tick to hold its lead lost the notches of that tick, and one that ran two ticks for one sample counted them twice. The host repeated a notch in every tick it predicted for a player whose frames were late or missing. Keys, sticks and pointers work as before.
  
  - An axis still moves one step a tick at most. When the notches of several ticks come in together, the next ticks take one step each until none is left.
  - On an axis with a wheel and other sources, the stronger one still wins the tick. After a turn, the axis goes back to where a key or a stick holds it.
  - A frame has a new optional field. `turned` names the axes a wheel moved, each with where it stands without the wheel. `Input.sampler` fills it in, and `Input.merge` and `Input.predict` read it. A number without it is a position, so add it to a frame you build by hand for a wheel. In `Story.run`, `hold` does so for an axis that only a wheel drives.
- 7d78e01: What a player presses and says now reaches the game in the order in which they did it, also when a frame comes too late. Before, a message in a frame that was in time could overtake the one before it, so "take the sword" and "drop the sword" could change places. Over WebRTC, where the packets of a guest overtake each other, the room now waits for the older one.
  
  The protocol of the wire has a new version, so a page and its room need the same release.
- 1049bef: Draw the selected tick on the page again when you scrub the inspector's timeline, physics included. Selecting an earlier tick pauses the game on it, and the clock of `Browser.attach` takes the commits to draw as `clock.pause(commits)`.
  
  Fix missed clicks in the inspector's Tree, World and Activity tabs while the game is running.
- d36ef16: Rays, `castShape`, `overlap` and `point` no longer find the last body of a match after it was freed. In a game with `Body2D.setup`, `Body3D.setup` or land, they went on finding it until another body joined. It is now gone as soon as one of several bodies is.
  
  Saves from an earlier build still load. A recording from an earlier build in which that happened diverges from that tick on.
- 75ab8bb: A `Transport.webSocket` or `Transport.connect` link that the other end closes still delivers the packets that had arrived, and then fails with `closed`. Before, it threw away those not yet read, so a client could miss the last confirmed ticks of a match.
- 73f6015: Two mistakes are now found early, or are none any more.
  
  - What only `make` can do, such as `Audio.cue` or `Node.state`, no longer compiles in the callback of `Node.group` or in `wire` of `Player.each` and `Seat.each`. It failed when the first member was made, with `Service not found: arcadekit/Node/Making`. A program without types is told the name of the audio call and where it belongs. Put the call in the `make` of the member.
  - `Node.all` works from the start: in the `gain` of an `Audio.mix`, in `Mode.enter` of the first mode, and in the `make` of a page. It failed with `reading 'freed'` until the root was made. A page leaves out nodes that are still being made.
- 919330e: A player who lets go of a stick or a button on a slow link now stops. When every frame of a player came too late, the host kept repeating what the player held in the last frame that was in time, for the rest of the match. It now predicts the player from the newest frame it has, late or not. A tick that is already confirmed never changes, and a frame that is in time still counts from its own tick.
- c0536f0: A player can no longer stop a match from being saved. A message that somebody wrote by hand to look like a mesh could end up in the state of a game, and then every checkpoint failed and nobody could join. Such a message is now ignored, like any other that does not fit.
- 39acdae: A page can read a value of a node that has an optional key. The types hid it before, as if it were a function. They now also hide a value with a function that may be `null` or `undefined`, as they do one with a function.
- 0e39621: A page that cannot be made says why, also when a node had begun to load something before the mistake. It said that the node "is not ready yet".
- a242b56: A page can use `Canvas.paint` or `Pixi.paint` beside a `Draw2D.viewport`. It failed with `draw.clip is not a function` when the paint was drawn first.
- dd4b80f: Code can pose the joints of a glTF model. `Three.joints(model, clips)` gives them as a value, in the pose of the clips. `at` says where one is, `put` and `turn` move some, and `Three.mixJoints` fades from one pose to another. `Draw3D.Model` takes the result as `joints`, in place of `model` and `clips`:
  
  ```ts
  const walking = Three.joints(model, clips)
  const waving = walking.turn({ "Arm.R": Quat.fromEuler({ roll: 2 }) })
  const joints = Three.mixJoints(walking, waving, greeting)
  ```
  
  All copies of a model now share one `AnimationMixer`. So change `model.scene` only before the model is first drawn, and a clip of your own in `model.animations` can only move places, rotations, scales and morph targets.
  
  [Pose the joints of a model](https://arcadekit.dev/guides/renderers/#pose-the-joints-of-a-model) shows how.
- 73f6015: `Quality.adaptive` no longer goes back and forth between two levels when one step saves a lot. A level that was too much waits before it is tried again, and twice as long each time. With 18 ms at one level, 8 ms at the next and a budget of 14 ms, the resolution changed 100 times in 6000 frames. Now it changes 13 times, and less and less often. `reset()` forgets which levels were too much.
- e948c9b: An `Audio.Sound` stays where it belongs when its `rate` changes. About one change in fifteen began one block late, and the clip was then up to 4 ms off until it ended. One that came back from silence then no longer matched one that had played on.
- 4d3ea62: What the root of a game does once, when a match begins, no longer runs again for a match that goes on. `Mode.enter` of its first mode and a timeline with `autoplay` ran again when a checkpoint was loaded and when an earlier tick was read.
  
  The inspector no longer lists what the `make` of the root logs there, as with every other node that is made again.
- 9a27dc3: One saved binding that cannot be read no longer deletes the others. `Input.layerStore` now reads each binding by itself. One that no longer decodes, such as one that another release wrote, is left out, and its action goes back to its default keys. Before, the player lost every key they had chosen, for every seat, and the next change saved that loss. The saved form stays the same.
- c8fbcf9: Fix the browser freezing when you move to another tick in the inspector, with the timeline or the step buttons, while the page has many nodes.
- c3bd0dc: A match gets the services that are around `Session.add`. Such a page compiled before, but a match at home failed with `Service not found`, or took the service of the program in place of the nearer one.
  
  ```ts
  const match = yield* Effect.provideService(Session.add("Match", Game), Physics2D.Engine, engine)
  ```
  
  A match in a room follows the same rule now. Its game no longer has the nodes and the seat of the page in reach.
- 4c9be0c: `hold` of `Story.run` presses a button once, on the first tick, and holds it after that, as a key and `hold` of `Story.simulate` do. It used to press the button again on every tick. A test that relied on that calls `press` for each press it needs.
- ef98062: Four fixes for pages whose nodes draw themselves:
  
  - **The inspector shows an earlier tick there too.** While it holds a match at the tick you picked, the nodes that follow the match are drawn as the game was at that tick, and a node that was not there yet is not drawn. A game node that has gone since then is not drawn, because what followed it is gone.
  - **A surface has round corners when its CSS says so.** `border-radius` on `[data-arcadekit-surface]` cuts the picture as it cuts a canvas. Before, the corners stayed square unless you added `overflow` yourself.
  - **`Node.Observed` keeps an Effect that answers with a branded string**, such as `Player.Id`. The types left it out before.
  - **A node can be where another one is**, as in `Node2D.bind(Node2D.poseOf(raft))`. Before, the page stopped with "signals still answer each other".
  
  The guides, the READMEs and the skill now draw with nodes.
- aa3e819: Two taps of a button stay two taps while a page waits for its room. A page that had run as far ahead as it may folded all that its player did meanwhile into one frame, and a frame says only that a button was pressed. Each tap now happens in a tick of its own when the match goes on, and its `ago` still says when it was. After a long wait that is eight taps at most, and all later ones count as the eighth. Messages and turns of a wheel are all kept, as before.
- 21ca9c4: The cubic and Bézier curves of `Tween` and `Timeline` give the same bits in every browser. Before, the last bit of a tween could differ between two machines, and so could their checkpoints. In Chromium and Node this changes the last bit of some values, so a replay that was recorded there before may differ.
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
