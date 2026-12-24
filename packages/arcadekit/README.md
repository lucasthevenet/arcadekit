# arcadekit

Write deterministic game scenes in TypeScript. Step them directly in tests, run a headless match with Effect services or mount them in a browser.

Install `arcadekit` alongside `effect@^4.2.1`. Use the same version for the core and any optional adapters.

[Ion Rush](https://github.com/lucasthevenet/arcadekit/tree/main/examples/ion-rush) is a playable 3D racer. The source links to individual features below lead to smaller regression fixtures.

## Build with a coding agent

The core package includes an [agent skill](./skills/arcadekit/SKILL.md) with focused references for [modeling](./skills/arcadekit/references/modeling.md), [testing](./skills/arcadekit/references/testing.md) and running a game. To use it directly, give your agent this prompt.

> Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` and follow the references relevant to the game we're building.

If you use the [Skills CLI](https://skills.sh/), run `npx skills sync` from your game project to link skills from installed dependencies. Installing Arcadekit alone leaves your agent settings untouched.

## Define a scene

A scene has a contract, its logic and any number of views. The contract says what other scenes may know. The logic holds the rules. A simulation reads no clock and starts no effects, so it runs the same way in a test, in a browser, on a server and in a replay.

```ts
import { Effect, Schema } from "effect"
import { Input, Player, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", { deadZone: 0.15 })])
})
const Rink = Scene.simulation({
  name: "Rink", input: Pad, model: Schema.Struct({ x: Schema.Finite })
})
const RinkLogic = Rink.logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({ x: x => x + $.input.Steer * 2 })
})

const player = Player.Id.make("0")
const glide = Effect.gen(function*() {
  const story = yield* Story.simulate(RinkLogic, { roster: [player] })
  story.hold(player, Pad.Steer, 1)
  story.tick()
  return story.model(Rink)?.x
})
console.log(Effect.runSync(glide)) // 162
```

The core includes `arcadekit/testing`, `arcadekit/ecs`, `arcadekit/assets`, `arcadekit/audio` and `arcadekit/browser`.

Define bodies, shapes and joints with `arcadekit/physics/2d` or `arcadekit/physics/3d`, and the physics of a world with `Physics2D.define` or `Physics3D.define`. Your program provides the solver as an Effect layer. For Rapier, install [`@arcadekit/rapier`](https://github.com/lucasthevenet/arcadekit/tree/main/packages/rapier) and the solver for your dimension. Provide `Rapier2D.layer` from `@arcadekit/rapier/2d` with `@dimforge/rapier2d-compat@0.21.0`, or `Rapier3D.layer` from `@arcadekit/rapier/3d` with `@dimforge/rapier3d-compat@0.21.0`.

Import `Vec2`, `Vec3`, `Quat`, `Mat3`, `Mat4`, `Bounds2`, `Bounds3` and `Scalar` from `arcadekit/math`. Use `Transform2D` and `Transform3D` from `arcadekit/spatial` to resolve parented entities, then build an immutable `Spatial2D` or `Spatial3D` grid or BVH for overlap, radius, nearest and ray queries.

Import `Nav` and `Steering` from `arcadekit/navigation` for weighted grids and convex 2D navigation meshes. Call `Nav.findPath(map, from, to)` for an immediate route, or keep `Nav.start(map, from, to)` in a model with `Nav.searchSchema` and call `Nav.advance(search, budget)` each tick. Once the route is found, `Steering.follow(position, route.path, next, speed * dt)` moves along the waypoints. See [Harbor Pilot](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/navigation/navigation.ts) for a boat that replans around obstacles.

Use `Statechart.make` and `Behavior.tree` from `arcadekit/ai` for modes that react to messages and for agent decisions. Store each definition's `schema` in your scene model or an ECS value component. Share one definition across agents and step their individual states each tick. [Pollen Patrol](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/ai/ai.ts) shows how rain interrupts a foraging bee while preserving its cargo.

Import `Level`, `Partition` and `Region` from `arcadekit/level` to turn Tiled, LDtk or glTF JSON metadata into typed spawn plans. Query nearby sections with `Partition.interest`, load them in an Effect scope and apply `Region.schedule` and `Region.activate` on simulation ticks. [Alpine Post](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/level/level.ts) streams five Tiled maps and preserves collected mail across unloads and replay.

Use `Inventory.define` and `Crafting.define` from `arcadekit/inventory` for stack limits, slot moves, transfers and recipe batches. Share the definitions and store separate inventories in your model, ECS or save profile. Inventory edits return a synchronous Effect `Result`. [Moonbrew](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/inventory/inventory.ts) shows how to reject an order without losing ingredients.

Use `Ability.define` from `arcadekit/abilities` for typed targets, resource costs, charges and shared cooldowns. Process casts and interruptions, then step each actor once per tick. The scene applies each pulse. [Skybloom](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/abilities/abilities.ts) shows instant rain, a three-pulse channel and a final bloom that spends the sunlight earned by growing trees.

Use `Dialogue.define` from `arcadekit/dialogue` for branching conversations with guarded replies. Use `Quest.define` from `arcadekit/quests` for prerequisites, objective counts and one-time claims. Store each definition’s `schema` in your model or save profile. [The Last Ferry](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/dialogue/dialogue.ts) connects the two through the choices a player makes.

Use `Progression.define` from `arcadekit/progression` for XP thresholds, level rewards and ranked skills. Store the track's `schema` in your model or save profile. [Reef Runner](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/progression/progression.ts) lets a diver earn points, buy upgrades and reassign them while exploring a reef.

Use `Turns.define` from `arcadekit/turns` for turn order, rounds, simultaneous choices and tick deadlines. [Orchard Draft](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/turns/turns.ts) switches from simultaneous predictions to sequential picks.

Use `$.after` and `$.cancel` to schedule messages in simulation ticks. Every scene draws from its own `$.random()` stream. [Starfall](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/timers/timers.ts) keeps its sky colors in a child scene, so they never move a target.

Both Rapier adapters support constrained bodies through `Joint` and kinematic movement through `frame.moveCharacter`. [Bell Walk](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/constraints/constraints.ts) combines automatic steps and a hinged bell.

Use `Animation.define` from `arcadekit/animation` for frame timing, transitions, weighted blends and tick markers. [Puffin Post](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/animation/animation.ts) connects a catch marker to the score.

Use `Timeline.define` and `Tween.to` from `arcadekit/timeline` to compose sequences and parallel tracks. [Moonrise Crossing](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/timeline/timeline.ts) includes a scrubber, pause and skip controls.

Import `Camera2D`, `Camera3D` and `Viewport` from `arcadekit/camera` for bounded follow, split screens, minimaps and picking. [Twin Trails](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/camera/camera.ts) uses two independent cameras.

`Canvas.draw` supports atlas sprites, bitmap text, nine-slice panels, path masks, filters, parallax and tilemaps from `Level.Grid`. [Cloud Cart](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/sprites/sprites-view.ts) demonstrates the drawing API.

The [Lantern Hill](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/lighting/lighting-three.ts) example combines shadows and level of detail with a pipeable `RenderGraph` from `@arcadekit/three` for depth outlines and glow.

`Particles` and `Trail` from `arcadekit/particles` run bounded visual effects independently of game randomness. See [Night Bloom](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/particles/particles.ts) for burst, continuous and trail settings.

`Quality` and `Visibility` from `arcadekit/quality` provide browser capability checks, adaptive resolution and culling. [Star Census](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/quality/quality-view.ts) demonstrates logical sizing as the drawing buffer changes.

`arcadekit/accessibility` includes DOM preferences, focus navigation, translated messages, timed captions and optional haptics. [Bell Garden](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/accessibility/accessibility-view.ts) supports English and Arabic.

`Command` and `Subscription` from `arcadekit/commands` run typed requests and keyed streams within an Effect scope. [Trail Radio](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/commands/commands.ts) replaces in-flight requests on selection.

A plugin is a module that exports a scene. `uses` names the scenes it reads, so a missing one is a type error where the tree is built. [Kite Festival](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/plugins/plugins.ts) builds one festival with the kite scene and one without. `Plugin.assemble` from `arcadekit/plugins` composes ECS declarations and Layers from several packages into one world.

Run a match on a dedicated worker with `Transport.port` and `SessionHost`. The page joins it like any other room and draws from its own prediction. [Little Current](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/worker/worker-thread.ts) shows both ends.

`Outbox.make` from `arcadekit/outbox` gives a policy a `box.commit` that stores a result and a delivery request together. The module provides SQLite, IndexedDB and memory stores. [Parcel Pier](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/outbox/outbox.ts) demonstrates recovery and destination deduplication.

Canvas 2D ships with `arcadekit/browser`. Choose `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` for a separate GPU renderer.

## Put it on a page

Each action lists its keys, gamepad buttons, sticks and pointers. A view draws one scene. The root of a page is a local scene, which belongs to this machine and holds the menus. It opens the simulation as a session.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"

const RinkView = Canvas.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(model => model.x), y: 90, radius: 8, fill: "teal" })
})

const App = Scene.local({ name: "App" })
const AppLogic = App.logic({ children: () => ({ rink: Session.local(RinkLogic, { seed: 7 }) }) })
const AppView = Browser.scene(AppLogic).make({
  view: h => h.main(h.h1("Rink"), h.children.rink(RinkView))
})

const element = document.getElementById("game")!
const page = Effect.runFork(Effect.scoped(Browser.run(AppView, element, { actions: [Pad] })))
```

`Browser.run` owns the clock, the devices and the surfaces. Interrupt the fiber to release them. `Browser.attach` returns a scoped handle instead, for a page that does more than show the game. Canvas, Pixi, Three and VGPU use the same `view(h, model)`, which may return one node, `null` or an array that mixes drawing nodes and child views.

For two players on one machine pass `seats: 2` to the session and to the page and give an action other keys for seat 1. `Input.Bindings` is a built-in scene that lets a player change them. See [Gate Rush](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/input/input.ts).

When the camera can turn, `Input.map` turns the stick before the rules, a recording or another machine gets it. Give the result to the session as `input`. See [Turn a stick by the camera](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera).

## Save and resume

A session's checkpoint is a JSON string. A local scene reads it with `$.checkpoint("rink")` and passes it back as `resume` on the next `Session.local`.

Use `Save.define` from `arcadekit/save` for schema-checked profiles, settings and checkpoints. Provide `IndexedDB.layer("my-game")` in the browser or `Save.memory` for headless tests. Writes check the slot revision and keep the previous value for recovery.

Import `Replay` and `Snapshot` from `arcadekit/replay`. Open a session with `record: true` and take `session.recording()`. `Replay.verify` runs every tick and compares each checkpoint. `Replay.run(logic, recording, { at })` stops at one tick. `Replay.diff` finds where two recordings part. Replaying starts no effects.

For local debugging, import `Inspector` from `arcadekit/inspector`. Mount the page with `const handle = yield* Browser.attach(screen, element)`, the panel with `yield* Inspector.mount(handle, { open: true })`, and run both with `yield* Browser.drive(handle, element)`. You can pause and step the game, read every scene, message and ECS entity, scrub back through its history, and export a checkpoint or a recording. The panel goes away when its scope closes.

Open **Profile** to select a slow tick and see its ECS systems, display frames, memory and network counters. Pass `collisions` to draw the solver geometry over your canvas. Without a page, use `const profile = yield* Profiler.attach(session)` and `yield* profile.snapshot`. `Profiler.traffic()` counts transport packets without storing them. See the [profiling guide](https://github.com/lucasthevenet/arcadekit/blob/main/apps/docs/src/content/docs/guides/profiling.md) and [Peg Drop](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/profiling/profiling-view.ts).

## Compose scenes

A parent selects its children from its model. Selecting a scene mounts it and leaving it out removes it. The key gives a scene its identity, so a new key is a new game.

A logic has two places for rules. `step` runs every tick. `on` runs when something happens, which is a press, a message to this scene or a message another scene emits.

```ts
import { Message } from "arcadekit"

class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}

const Race = Scene.simulation({
  name: "Race", model: Schema.Struct({ ticks: Schema.Int }), emits: [Finished]
})
const RaceLogic = Race.logic({
  init: () => ({ ticks: 0 }),
  step($) {
    const next = $.evolve({ ticks: n => n + 1 })
    return $.model.ticks === 599 ? next.emit(new Finished({ ticks: 600 })) : next
  }
})

const Menu = Input.actions("Menu", { Again: Input.button([Input.key("Enter")]) })
const Cup = Scene.local({
  name: "Cup", input: Menu,
  model: Schema.Struct({ run: Schema.Int, result: Schema.NullOr(Schema.Int) })
})
const CupLogic = Cup.logic({
  uses: [Scene.optional(Race)],
  init: () => ({ run: 1, result: null }),
  children: ({ model }) => ({ race: Session.local(RaceLogic, { key: model.run, frozen: model.result !== null }) }),
  on: {
    Again: $ => $.set({ run: $.model.run + 1, result: null }),
    Race: { Finished: ($, { ticks }) => $.evolve({ result: ticks }) }
  }
})
```

- What a player does is input, and a button on the page counts. `h.button.on("click", Menu.Again)` does what Enter does. `Input.choice` is input with data, such as the card to play.
- What scenes tell each other is a message. A contract lists what a scene `accepts` and what it `emits`.
- `uses` names the other scenes of a logic. `$.get(Race)` reads what a scene `shares`, `on: { Race: ... }` hears what it emits and `$.send(Other, message)` tells it something.
- `captures` on a contract makes a dialog modal. The scenes outside it stop hearing the actions it captures.
- A local scene runs Effects with `$.run` and streams with `$.watch`. A `Policy` runs one for a confirmed message of a simulation, on the authority alone.
- Several views can show one scene. Place each with `h.children.<name>(View)`.

See [Wind Relay](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/relay/relay.ts) for a lobby, a pausable race and results.

## Play online

Change `Session.local` to `Session.online(RaceLogic, { room, seats })` and give the page a `Session.Transport` layer. The page predicts its own player and rolls back when the authority disagrees. Key a scene by `Player.Id` to give each member a scene with their own controls.

The views of the race draw what the page predicts. The scenes around it read what the match has confirmed, so a score or a winner is never taken back. `$.predicted.get(Race)` reads what the player sees, for a camera that follows a car. In a view of the race, `h.confirmed.model` is what the match has confirmed.

`SessionHost.host` from `arcadekit/server` runs the authority, `host.admit` hands out members and `SessionHost.pace` is its clock. `Transport` from `arcadekit/transport` has bounded WebSocket, worker and in-memory connections. [Rally Bay](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/server/server-node.ts) shows two browsers sharing one Node host. The [relay](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/players/arena.ts) supports local play and up to 64 connected players. Run `pnpm run bench:rollback` for [capacity measurements](https://github.com/lucasthevenet/arcadekit/blob/main/bench/rollback.md).

Use `SessionAuth` from `arcadekit/rooms` to verify sessions. Implement matchmaking, invitations and reconnect policy in application code using `SessionHost.host` and `host.admit`, which hold one member of the match per membership. [Windward Cup](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/rooms/rooms-service.ts) shows how a lobby starts a dedicated server and recovers a player connection.

Use `Replica` and `Interest` from `arcadekit/replication` to send each connection a filtered view of confirmed state. [Lantern Reef](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/replication/replication.ts) combines acknowledged deltas, interpolated positions, sonar range and private collection targets. Pass the projection to `SessionHost` as `replication`, which then serves every connection a view of its own member and never the committed tree. Show what arrives with `Session.replica`.

Import `Story`, `Property`, `TestDevices`, `TestNetwork` and `Leaks` from `arcadekit/testing` to write scene assertions, shrink generated inputs, simulate device events and packet faults, and verify cleanup after scope exit. [Echo Pass](https://github.com/lucasthevenet/arcadekit/blob/main/test/fixtures/testing/testing.ts) runs the same checks in Node and a browser.

See the [Arcadekit guides](https://github.com/lucasthevenet/arcadekit/tree/main/apps/docs/src/content/docs/guides/) and [examples](https://github.com/lucasthevenet/arcadekit/tree/main/examples) for scene composition, scoped sessions, rendering and testing.
