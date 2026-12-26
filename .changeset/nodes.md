---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
"@arcadekit/rapier": minor
---

Build a game as a tree of nodes. Nodes replace scenes, and every game needs edits. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.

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

**Views.** `Browser.node`, `Canvas.node`, `Pixi.node`, `Three.node` and `Vgpu.node` say how one class of nodes looks. `h.nodes` draws the nodes below, and `h.session` shows a game. Run the page with `Browser.run`, or a single game with `Browser.game`. A page reads what an online match has confirmed, so a score is never taken back, and `match.predicted` reads what the player sees. A renderer of your own can say how it places nodes with `nodes` in `Renderer.define`.

**Views as nodes, an early version for the canvas, PixiJS, vgpu and Three.js.** `Node.follow(Tank, TankView)` gives each tank a node of the page that comes and goes with it and keeps its own state through a rollback. It sees the tank as `Node.Observed<typeof Tank>`, hears each signal once, moves with the display through `Node.frame`, and plays its `Node.ending` when the tank is gone. `Node.between` gives a value of the game on its way between two ticks, `Node.Reading<number>` is the type of such a value as a prop, and `Node.load` an asset for as long as the node lives. `Node2D.bind` and `Node3D.bind` put a view where its data says, for a game that has no places of its own.

`Draw2D` has shapes and a camera to add, which `Canvas.layer` draws, or `Pixi.layer` from `@arcadekit/pixi` and `Vgpu.layer` from `@arcadekit/vgpu` with the same look. `Draw3D` from `@arcadekit/three` has shapes, meshes, models, lights, fog and a camera, which `Three.layer` draws. A `Three` view has `h.fog` too. `Browser.surface(Page, { size: "fill" })` shows them, the plane over what is in space. Both have a `layer` for a picture with a camera of its own. `Canvas.paint`, `Pixi.paint`, `Vgpu.paint` and `Three.paint` are for drawing by hand. `Canvas.node`, `Pixi.node`, `Vgpu.node` and `Three.node` work beside them. `Renderer.nodes` makes such shapes for a renderer of your own.

`Pixi` takes CSS colours, a CSS `font`, text on its `"baseline"`, and any image, canvas or video of the browser. Its circles, round corners and text stay sharp when a container makes them larger. `effect` is now a peer dependency of `@arcadekit/pixi`.

`Vgpu` takes CSS colors as a `fill`. With `antialias`, circles are smooth too, and the clear parts of an image no longer darken its edges.

**Sessions.** Run a game without a page through `Session.run`. Host a match with `SessionHost.host`, seat members with `admit` and join with `SessionHost.join`. `Replay.run` checks, seeks and plays a recording.

**Tests.** `Story.simulate` drives a game or a single node, and `Story.run` a whole page. `Inspector.mount` shows the whole tree, its worlds and its history.

Remove `Scene`, `BrowserHost`, `BrowserInput`, `Game`, `Roster`, `Multiplayer`, `ServerHost`, `ClientHost`, `WorkerHost`, `Select`, `Ui` and `Presentation`, and the imports `arcadekit/client`, `arcadekit/multiplayer`, `arcadekit/worker` and `arcadekit/ui`.
