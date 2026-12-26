# @arcadekit/rapier

## 1.0.0-alpha.3

### Minor Changes

- 072b4fd: Hear the contacts of a world with `Node.connect(world.heard(Physics2D.Contact), ...)`, or `Physics3D.Contact`, in the node that holds it. A body that is a node has the signals `entered` and `exited` instead. Remove the solver's `events` option and the implicit world event handlers.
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

## 1.0.0-alpha.2

### Patch Changes

- Updated dependencies [31fe58b]
- Updated dependencies [293f554]
  - arcadekit@1.0.0-alpha.2

## 1.0.0-alpha.1

### Major Changes

- 4401044: Move the Rapier solvers to `@arcadekit/rapier`. Import `Rapier2D` from `@arcadekit/rapier/2d` or `Rapier3D` from `@arcadekit/rapier/3d`. Install the matching `@dimforge/rapier2d-compat@0.21.0` or `@dimforge/rapier3d-compat@0.21.0` peer.
  
  Update body, shape, joint and engine service imports to use `arcadekit/physics/2d` or `arcadekit/physics/3d`.
  
  Import `freeze` from `arcadekit/Utils` to recursively freeze scene data in place.

### Patch Changes

- Updated dependencies [54ba905]
- Updated dependencies [4401044]
  - arcadekit@1.0.0-alpha.1
