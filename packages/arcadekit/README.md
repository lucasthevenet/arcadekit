# arcadekit

Build games in TypeScript as trees of nodes, as in Godot, on top of Effect. A game is deterministic, so the same nodes run in a test, in a browser, on a server and in a replay.

Install `arcadekit` alongside `effect@^4.2.1`. Use the same version for the core and any optional adapters.

## Build with a coding agent

The core package includes an [agent skill](./skills/arcadekit/SKILL.md) with focused references for [modeling](./skills/arcadekit/references/modeling.md), [testing](./skills/arcadekit/references/testing.md) and running a game. To use it directly, give your agent this prompt.

> Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` and follow the references relevant to the game we're building.

If you use the [Skills CLI](https://skills.sh/), run `npx skills sync` from your game project to link skills from installed dependencies. Installing Arcadekit alone leaves your agent settings untouched.

## Write a node

A car, a door and a match are nodes. Each one is an Effect service with its own state, children and behavior in one class. A scene is a node that adds other nodes.

```ts
import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", {
  Steer: Input.axis()
})
class Finished extends Message.make("Finished") {}

class Skater extends Node.Service<Skater>()("Skater", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(160)
    const finished = yield* Node.signal()
    yield* Node.process(Effect.gen(function*() {
      const { Steer } = yield* Input.read(Pad), dt = yield* Node.delta
      const before = yield* x.get, now = Math.min(before + Steer * 120 * dt, 300)
      yield* x.set(now)
      if (now === 300 && before < 300) yield* finished.emit()
    }))
    return { x: x.get, finished }
  })
}) {}

class Rink extends Node.Service<Rink>()("Rink", {
  make: Effect.gen(function*() {
    // One skater for each player, and the rink decides what a finish means.
    const skaters = yield* Player.each("Skaters", Skater, {
      wire: skater => Node.connect(skater.finished, () => Node.announce(new Finished()))
    })
    return { skaters: skaters.all }
  })
}) {}
const RinkGame = Node.simulation(Rink, { input: [Pad], emits: [Finished] })

const player = Player.Id.make("0")
const glide = Effect.gen(function*() {
  const story = yield* Story.simulate(RinkGame, { roster: [player] })
  story.hold(player, Pad.Steer, 1)
  // The skater joins in the first tick and moves from the second.
  story.tick(2)
  return story.read(rink => Effect.flatMap(rink.skaters, ([skater]) => skater!.x))
})
console.log(Effect.runSync(glide)) // 162
```

- `make` runs when a node joins the tree, and again after a load or a rollback. It declares state, children and handlers, and cannot read the state of other nodes. `Node.process` runs every tick, and `Node.connect` when something happens. `Node.delta` is the length of a tick in seconds.
- What `make` returns is what other nodes may use. A node finds one above it with `yield* Rink`. A game that lacks a node somebody asks for does not compile.
- `Player.each` keeps a node for each player. In it, and in every node below it, `Input` means the controls of that player.
- Signals go up and calls go down, so a node never imports its parent.
- `Node.state` holds what a node remembers. Saves, replays, rollback and online play need no code for it.
- `Mode.make` gives a node modes, such as calm and chasing. Each has state, children, timers and handlers that end with it.
- `Node.after`, `Node.every` and `Node.timer` count ticks. `Random` and `Clock` from Effect are those of the match.

See [Build bigger games with nodes](https://arcadekit.dev/guides/nodes/).

## Find what you need

The core includes `arcadekit/testing`, `arcadekit/ecs`, `arcadekit/assets`, `arcadekit/audio` and `arcadekit/browser`.

Say what a page sounds like in its nodes: `Audio.cue` plays a clip when something happens, and `Audio.Sound` is music or an engine that comes from where its node is. `WebAudio.layer` from `arcadekit/browser` is the device.

Make a node a physics body with `Body2D.make` from `arcadekit/physics/2d` or `Body3D.make` from `arcadekit/physics/3d`, or a trigger with `area`. Your program provides the solver as an Effect layer. Install [`@arcadekit/jolt`](https://github.com/lucasthevenet/arcadekit/tree/main/packages/jolt), and provide `Jolt2D.layer` from `@arcadekit/jolt/2d` or `Jolt3D.layer` from `@arcadekit/jolt/3d`.

For hundreds of equal things, put an ECS world in one node with `World.add` from `arcadekit/ecs`. A game does not need one otherwise.

Import `Vec2`, `Vec3`, `Quat`, `Mat3`, `Mat4`, `Bounds2`, `Bounds3`, `Noise` and `Scalar` from `arcadekit/math`. Use `Transform2D` and `Transform3D` from `arcadekit/ecs` to resolve parented entities, and `Spatial2D` or `Spatial3D` from `arcadekit/spatial` to index any list in a grid or BVH for overlap, radius, nearest and ray queries. `damp`, `smoothDamp` and `spring` of `Scalar`, `Vec2`, `Vec3` and `Quat` go after a target that can move at any time, the same at any tick rate. `accelerate` speeds up, brakes and turns in times that you set, with a grip for the ground. `moveTowards` goes at an even rate, and `clampLength` keeps a vector short. `reflect` and `projectOnPlane` of `Vec2` and `Vec3` bounce and slide off the normal of a hit, and `angleBetween(normal, up)` is its slope. `Quat.lookRotation` aims, `Quat.rotateTowards` turns at an even rate, and `Quat.toEuler` reads yaw, pitch and roll. `Noise.simplex` and `Noise.value` give smooth random numbers for ground, clouds and shakes, with the same bits for a seed on every machine. `Spatial2D.nearest(Enemy)` finds the nearest node among those that call `Spatial2D.member()`.

Import `Nav` and `Steering` from `arcadekit/navigation` for weighted grids and convex 2D navigation meshes. Call `Nav.findPath(map, from, to)` for an immediate route, or keep `Nav.start(map, from, to)` in a `Node.state` with `Nav.searchSchema` and call `Nav.advance(search, budget)` each tick. On a grid, pass `{ radius: 0.4 }` as the last argument to get straight lines that a unit of that size has room for. Once the route is found, `Steering.follow(position, route.path, next, speed * dt)` moves along the waypoints. To keep units from walking through each other, declare `Avoidance.unit({ radius: 0.4 })` in `make` and move each node by the velocity that `unit.follow(route.path, { speed, map })` gives.

Use `Behavior.make` from `arcadekit/ai` for a node that chooses between many plans. Its tasks are Effects that move the node, read its state and ask the nodes above, and the node runs them on every tick. For a few clear ways to act, use `Mode.make`.

Import `Level` from `arcadekit/level` to turn Tiled, LDtk or glTF JSON metadata into typed maps. `Level.add` makes a node of each object. For a large world, `Level.world` keeps a node for each section near a player and loads its map on the authority. See [Authored worlds and streaming](https://arcadekit.dev/guides/level/).

Import `Land` from `arcadekit/land` for ground with hills. `Land.make` calculates it and `Land.image` loads it from a heightmap. `Land.add` puts it in a match, where bodies of `@arcadekit/jolt/3d` stand on it, and `Draw3D.Land` of `@arcadekit/three` draws it. `Land.placeAt` says how high and how steep it is at a place, and `Land.change` digs a crater during a match. See [Land with hills](https://arcadekit.dev/guides/land/).

Use `Inventory.define` and `Crafting.define` from `arcadekit/inventory` for stack limits, slot moves, transfers and recipe batches. Share the definitions and store separate inventories in your nodes, ECS or save profile. Inventory edits return a synchronous Effect `Result`.

Give a node abilities with `Ability.make` from `arcadekit/abilities`. Each has a price of costs, charges and cooldowns, and a timeline that plays while it is cast.

Use `Dialogue.define` from `arcadekit/dialogue` for branching conversations with guarded replies. Use `Quest.define` from `arcadekit/quests` for prerequisites, objective counts and one-time claims. Keep their state in a node or a save profile, with the `schema` of the definition.

Use `Progression.define` from `arcadekit/progression` for XP thresholds, level rewards and ranked skills. Keep a track in a node or a save profile, with the `schema` of the definition.

Use `Turns.define` from `arcadekit/turns` for turn order, rounds, simultaneous choices and tick deadlines.

Both dimensions support constrained bodies through `Joint` and kinematic movement with `slide`.

[`Animation.add`](https://arcadekit.dev/guides/animation/) from `arcadekit/animation` is a node that plays the clips of a sprite sheet or a glTF model, with fades and a signal for each marker. `Draw2D.AnimatedSprite` and `Draw3D.Model` draw its pose.

Use `Tween.make` from `arcadekit/timeline` for a value that glides to where it is sent, and `Timeline.make` for a sequence that moves values and runs effects.

`Draw2D.Camera` is a node that follows the node it is in, with limits, smoothing and margins. It says which point of the world is under the pointer, and `Draw2D.viewport` splits the screen. See [Cameras](https://arcadekit.dev/guides/camera/).

`Canvas.draw` supports atlas sprites, bitmap text, nine-slice panels, path masks, filters, parallax and tilemaps from `Level.Grid`.

Use [`RenderGraph`](https://arcadekit.dev/guides/lighting/) from `@arcadekit/three` to combine rendering passes such as depth outlines and glow.

[`Draw2D.Particles`](https://arcadekit.dev/guides/particles/) is a node that emits sparks and smoke, and `Draw3D.Particles` from `@arcadekit/three` does so in space. `Particles`, `Particles3D` and `Trail` from `arcadekit/particles` run the same bounded effects for a picture you draw by hand.

`Quality` from `arcadekit/quality` provides browser capability checks and adaptive resolution.

`arcadekit/ui` has [controls](https://arcadekit.dev/guides/controls/): labels, bars, buttons, sliders and the containers that lay them out, drawn with any 2D renderer and used with a pointer, a gamepad or a screen reader.

`arcadekit/accessibility` includes DOM preferences, translated messages, timed captions and optional haptics.

A plugin is a module that exports a node. What it needs of the game around it is a `Node.Contract`, so a missing one is a type error.

Run a match on a dedicated worker with `Transport.port` and `Room`. The page joins it like any other room and draws from its own prediction.

`Outbox.make` from `arcadekit/outbox` gives a policy a `box.commit` that stores a result and a delivery request together. The module provides SQLite, IndexedDB and memory stores.

Canvas 2D ships with `arcadekit/browser`. Choose `@arcadekit/pixi` or `@arcadekit/three` for a separate GPU renderer, or `@arcadekit/gpu` to draw a world with WebGPU and no other library.

## Put it on a page

`Input.bind` says which keys, gamepad buttons, sticks and pointers drive each action, and `Input.layer` gives that to the page. The rules never name a device. The page around a game is a tree of nodes too. It belongs to this machine, holds the menus and opens the game as a session. One that follows a node of the game draws it.

```ts
import { Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

const PadKeys = Input.bind(Pad, {
  Steer: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", { deadZone: 0.15 })]
})

class SkaterView extends Node.Service<SkaterView>()("SkaterView", {
  make: ({ x }: Node.Observed<typeof Skater>) =>
    Draw2D.Circle.add("Body", { x: Node.between(x), y: 90, radius: 8, fill: "teal" })
}) {}

class App extends Node.Service<App>()("App", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", RinkGame, { at: Session.here({ seed: 7 }) })
    yield* Node.follow(Skater, SkaterView, { in: match })
    const done = yield* Node.state(false)
    yield* Node.connect(match.heard(Finished), () => done.set(true))
    return { done: done.get }
  })
}) {}
const picture = Browser.surface(App, { size: [320, 180], label: "The rink" })
const AppView = Browser.node(App, Effect.fn(function*(h, { done }) {
  return h.main(h.h1((yield* done) ? "Finished" : "Rink"), h.viewport(picture))
}))

const element = document.getElementById("game")!
const page = Effect.runFork(
  Browser.run(AppView, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Effect.scoped)
)
```

`Browser.run` owns the clock, the devices and the surfaces. Interrupt the fiber to release them. `Browser.attach` returns a scoped handle instead, for a page that does more than show the game. `Browser.surface` shows what a node and those below it draw. The layer says what draws: `Canvas.layer`, or that of Pixi, Three or Gpu. `Browser.game` makes a page of one game and nothing else.

For two players on one machine `Input.layerSeats` takes the place of `Input.layer`, with a table of keys for each. On the page, `Seat.each` gives each of them a branch with their own controls, such as a HUD, and `Input.bindings` in it lets them change their keys.

For computer opponents open the match `at: Session.here({ fill: 4 })`, and play for whoever is not there with `Input.drive` in a node of their branch. See [Let a bot play](https://arcadekit.dev/guides/input/#let-a-bot-play).

When the camera can turn, `Input.map` in the branch of a seat turns the stick before the rules, a recording or another machine gets it. See [Turn a stick by the camera](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera).

## Save and resume

A session's checkpoint is a JSON string. A page reads it with `yield* match.checkpoint` and passes it back as `resume` to the next `Session.here`.

Use `Save.define` from `arcadekit/save` for schema-checked profiles, settings and checkpoints. Provide `IndexedDB.layer("my-game")` in the browser or `Save.memory` for headless tests. Writes check the slot revision and keep the previous value for recovery.

Import `Replay` and `Snapshot` from `arcadekit/replay`. Open a session with `record: true` and take `session.recording()`. `Replay.verify` runs every tick and compares each checkpoint. `Replay.run(game, recording, { at })` stops at one tick. `Replay.diff` finds where two recordings part. Replaying starts no effects.

For local debugging, install `@arcadekit/devtools` and import `DevTools` from it. Provide `DevTools.layer({ open: true })` to `Browser.run` beside the other layers of the page. You can pause and step the game, read every node, message and ECS entity, scrub back through its history, and export a checkpoint or a recording. The panel goes away with its layer.

Open **Profile** to select a slow tick and see its nodes and ECS systems, display frames, memory and network counters. Pass `collisions` to draw the solver geometry over your canvas. Without a page, use `const profile = yield* Profiler.attach(session)` and `yield* profile.snapshot`. `Profiler.traffic()` counts transport packets without storing them. `arcadekit/inspect` has what these tools read, for a tool of your own. See the [profiling guide](https://arcadekit.dev/guides/profiling/).

## Compose the page

Screens, menus and dialogs are nodes. Opening one spawns it, and freeing it ends its session, its timers and the work it started.

```ts
const Menu = Input.actions("Menu", { Again: Input.button() })

class Round extends Node.Service<Round>()("Round", {
  make: Effect.gen(function*() {
    const over = yield* Node.state(false)
    const match = yield* Session.add("Match", RinkGame, { frozen: over.get })
    yield* Node.connect(match.heard(Finished), () => over.set(true))
    return { match, over: over.get }
  })
}) {}

class Cup extends Node.Service<Cup>()("Cup", {
  make: Effect.gen(function*() {
    const rounds = yield* Node.group("Rounds", Round)
    yield* rounds.spawn()
    yield* Node.connect(Seat.anyone.pressed(Menu.Again), () => Effect.andThen(rounds.free(), rounds.spawn()))
  })
}) {}
```

- What a player does is input, and a button on the page counts. `h.button.on("click", Menu.Again)` does what Enter does. What carries data, such as the card to play, is a `Message.player` for a game and a method of the node on a page.
- `frozen` stops the clock of a session. `Seat.anyone.capture` makes a dialog modal: the nodes outside it stop hearing the actions it captures.
- A page reads a game with `match.read` and hears what it announces with `match.heard`. It cannot change a game, only do what a player could.
- A node of the page runs an Effect beside it with `Node.fork`. A `Policy` runs one for a confirmed message of a game, on the authority alone.

See [Build the page around a game](https://arcadekit.dev/guides/page/) for menus, pause controls and services.

## Play online

Open the match `at: Session.room("harbor")` and give the page a `Session.Transport` layer. `playing` says who at this machine plays, so two people on a couch can join a room together. The page predicts its own player and rolls back when the authority disagrees. The nodes do not change.

What follows the game draws what the page predicts. The page around it reads what the match has confirmed, so a score or a winner is never taken back. `match.predicted` reads what the player sees, for a speedometer. In a node that follows the game, `Node.confirmed` reads what the match has confirmed.

`Room.open` from `arcadekit/server` runs the match on your server and `Room.pace` is its clock. `Room.greet` reads who is at the other end of a link, and `room.admit` lets them in. With a `key` and some `grace`, somebody who drops gets the same player back. `Transport` from `arcadekit/transport` has bounded WebSocket, WebRTC, worker and in-memory connections. Over WebRTC, one player's page can [host the match without a server](https://arcadekit.dev/guides/multiplayer/#connect-two-browsers-without-a-server). Run `pnpm run bench:rollback` for [capacity measurements](https://github.com/lucasthevenet/arcadekit/blob/main/bench/rollback.md).

Use `SessionAuth` from `arcadekit/rooms` to verify sessions. Implement matchmaking and invitations in application code, and open a `Room` for each lobby that starts. `reserve` gives everybody the place they had in the lobby.

For many players, say `authority: "server"` in `Node.simulation`. The server then runs all of the game. Each page gets only the part that its players may know, and runs ahead on that part. With `Known`, a value or a node says who may know it. That also hides what a player must not know, such as a hand of cards or a monster around the corner. Read [Hidden information](https://arcadekit.dev/guides/hidden-information/).

Import `Story`, `Property`, `TestDevices`, `TestNetwork` and `Leaks` from `arcadekit/testing` to write assertions about a game, shrink generated inputs, simulate device events and packet faults, and verify cleanup after scope exit.

See the [Arcadekit guides](https://arcadekit.dev/guides/) for nodes, pages, sessions, rendering and testing.
