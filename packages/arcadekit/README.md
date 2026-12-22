# arcadekit

Write deterministic game scenes in TypeScript. Step them directly in tests, run a headless match with Effect services or mount them in a browser.

Install `arcadekit` alongside `effect@^4.2.1`. Use the same version for the core and any optional adapters.

## Build with a coding agent

The core package includes an [agent skill](./skills/arcadekit/SKILL.md) with focused references for [modeling](./skills/arcadekit/references/modeling.md), [testing](./skills/arcadekit/references/testing.md) and running a game. To use it directly, give your agent this prompt.

> Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` and follow the references relevant to the game we're building.

If you use the [Skills CLI](https://skills.sh/), run `npx skills sync` from your game project to link skills from installed dependencies. Installing Arcadekit alone leaves your agent settings untouched.

## Define a scene

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: Input.layout({ steer: Input.axis() }),
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({ x: x => x + $.input.steer * 120 * $.dt })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

The core includes `arcadekit/testing`, `arcadekit/ecs`, `arcadekit/assets`, `arcadekit/audio`, `arcadekit/ui` and `arcadekit/browser`.

Define bodies, shapes and joints in `arcadekit/physics/2d` or `arcadekit/physics/3d`. For Rapier, install [`@arcadekit/rapier`](https://github.com/lucasthevenet/arcadekit/tree/main/packages/rapier) and the solver for your dimension. Import `Rapier2D` from `@arcadekit/rapier/2d` with `@dimforge/rapier2d-compat@0.21.0`, or `Rapier3D` from `@arcadekit/rapier/3d` with `@dimforge/rapier3d-compat@0.21.0`.

Import `Vec2`, `Vec3`, `Quat`, `Mat3`, `Mat4`, `Bounds2`, `Bounds3` and `Scalar` from `arcadekit/math`. Use `Transform2D` and `Transform3D` from `arcadekit/spatial` to resolve parented entities, then build an immutable `Spatial2D` or `Spatial3D` grid or BVH for overlap, radius, nearest and ray queries.

Import `Nav` and `Steering` from `arcadekit/navigation` for weighted grids and convex 2D navigation meshes. Call `Nav.findPath(map, from, to)` for an immediate route, or keep `Nav.start(map, from, to)` in a model with `Nav.searchSchema` and call `Nav.advance(search, budget)` each tick. Once the route is found, `Steering.follow(position, route.path, next, speed * dt)` moves along the waypoints. See [Harbor Pilot](https://github.com/lucasthevenet/arcadekit/blob/main/examples/navigation/navigation.ts) for a boat that replans around obstacles.

Use `Statechart.make` and `Behavior.tree` from `arcadekit/ai` for event-driven modes and agent decisions. Store each definition's `schema` in your scene model or an ECS value component. Share one definition across agents and step their individual states each tick. [Pollen Patrol](https://github.com/lucasthevenet/arcadekit/blob/main/examples/ai/ai.ts) shows how rain interrupts a foraging bee while preserving its cargo.

Import `Level`, `Partition` and `Region` from `arcadekit/level` to turn Tiled, LDtk or glTF JSON metadata into typed spawn plans. Query nearby sections with `Partition.interest`, load them in an Effect scope and apply `Region.schedule` and `Region.activate` on simulation ticks. [Alpine Post](https://github.com/lucasthevenet/arcadekit/blob/main/examples/level/level.ts) streams five Tiled maps and preserves collected mail across unloads and replay.

Use `Inventory.define` and `Crafting.define` from `arcadekit/inventory` for stack limits, slot moves, transfers and recipe batches. Share the definitions and store separate inventories in your model, ECS or save profile. Inventory edits return a synchronous Effect `Result`. [Moonbrew](https://github.com/lucasthevenet/arcadekit/blob/main/examples/inventory/inventory.ts) shows how to reject an order without losing ingredients.

Use `Ability.define` from `arcadekit/abilities` for typed targets, resource costs, charges and shared cooldowns. Process casts and interruptions, then step each actor once per tick. The scene applies each pulse. [Skybloom](https://github.com/lucasthevenet/arcadekit/blob/main/examples/abilities/abilities.ts) shows instant rain, a three-pulse channel and a final bloom that spends the sunlight earned by growing trees.

Use `Dialogue.define` from `arcadekit/dialogue` for branching conversations with guarded replies. Use `Quest.define` from `arcadekit/quests` for prerequisites, objective counts and one-time claims. Store each definition’s `schema` in your model or save profile. [The Last Ferry](https://github.com/lucasthevenet/arcadekit/blob/main/examples/dialogue/dialogue.ts) connects the two through typed scene messages and events.

Use `Progression.define` from `arcadekit/progression` for XP thresholds, level rewards and ranked skills. Store the track's `schema` in your model or save profile. [Reef Runner](https://github.com/lucasthevenet/arcadekit/blob/main/examples/progression/progression.ts) lets a diver earn points, buy upgrades and reassign them while exploring a reef.

Use `Turns.define` from `arcadekit/turns` for turn order, rounds, simultaneous choices and tick deadlines. [Orchard Draft](https://github.com/lucasthevenet/arcadekit/blob/main/examples/turns/turns.ts) switches from simultaneous predictions to sequential picks.

Use `$.after`, `$.every` and `$.cancel` to schedule messages in simulation ticks. [Starfall](https://github.com/lucasthevenet/arcadekit/blob/main/examples/timers/timers.ts) uses `$.random.for(key)` to separate target placement from sky colors.

Both Rapier adapters support constrained bodies through `Joint` and kinematic movement through `frame.moveCharacter`. [Bell Walk](https://github.com/lucasthevenet/arcadekit/blob/main/examples/constraints/constraints.ts) combines automatic steps and a hinged bell.

Use `Animation.define` from `arcadekit/animation` for frame timing, transitions, weighted blends and tick markers. [Puffin Post](https://github.com/lucasthevenet/arcadekit/blob/main/examples/animation/animation.ts) connects a catch marker to the score.

Use `Timeline.define` and `Tween.to` from `arcadekit/timeline` to compose sequences and parallel tracks. [Moonrise Crossing](https://github.com/lucasthevenet/arcadekit/blob/main/examples/timeline/timeline.ts) includes a scrubber, pause and skip controls.

Import `Camera2D`, `Camera3D` and `Viewport` from `arcadekit/camera` for bounded follow, split screens, minimaps and picking. [Twin Trails](https://github.com/lucasthevenet/arcadekit/blob/main/examples/camera/camera.ts) uses two independent cameras.

`Canvas.draw` supports atlas sprites, bitmap text, nine-slice panels, path masks, filters, parallax and tilemaps from `Level.Grid`. [Cloud Cart](https://github.com/lucasthevenet/arcadekit/blob/main/examples/sprites/sprites-view.ts) demonstrates the drawing API.

The [Lantern Hill](https://github.com/lucasthevenet/arcadekit/blob/main/examples/lighting/lighting-three.ts) example combines shadows and level of detail with a pipeable `RenderGraph` from `@arcadekit/three` for depth outlines and glow.

`Particles` and `Trail` from `arcadekit/particles` run bounded visual effects independently of game randomness. See [Night Bloom](https://github.com/lucasthevenet/arcadekit/blob/main/examples/particles/particles.ts) for burst, continuous and trail settings.

`Quality` and `Visibility` from `arcadekit/quality` provide browser capability checks, adaptive resolution and culling. [Star Census](https://github.com/lucasthevenet/arcadekit/blob/main/examples/quality/quality-view.ts) demonstrates logical sizing as the drawing buffer changes.

`arcadekit/accessibility` includes DOM preferences, focus navigation, translated messages, timed captions and optional haptics. [Bell Garden](https://github.com/lucasthevenet/arcadekit/blob/main/examples/accessibility/accessibility-view.ts) supports English and Arabic.

`Command` and `Subscription` from `arcadekit/commands` run typed requests and keyed streams within an Effect scope. [Trail Radio](https://github.com/lucasthevenet/arcadekit/blob/main/examples/commands/commands.ts) replaces in-flight requests on selection.

Use `Plugin.define` and `Plugin.assemble` from `arcadekit/plugins` to compose ECS declarations and scoped Layers. [Kite Festival](https://github.com/lucasthevenet/arcadekit/blob/main/examples/plugins/plugins.ts) checks plugin compatibility on restore.

`WorkerHost` from `arcadekit/worker` runs fixed-tick scenes on a dedicated worker. [Little Current](https://github.com/lucasthevenet/arcadekit/blob/main/examples/worker/worker-view.ts) reuses transferable render buffers and supports OffscreenCanvas.

`Policy.durable(box).on` commits a result and a delivery request together. `arcadekit/outbox` provides SQLite, IndexedDB and memory stores. [Parcel Pier](https://github.com/lucasthevenet/arcadekit/blob/main/examples/outbox/outbox.ts) demonstrates recovery and destination deduplication.

Canvas 2D ships with `arcadekit/browser`. Choose `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` for a separate GPU renderer.

Use the same scene with a keyboard, gamepad or touchscreen. All renderers accept typed bindings and one-shot message triggers.

```ts
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Rink).make({
  size: [320, 180],
  profiles: [{
    name: "Controls",
    bindings: {
      steer: Input.strongest(
        Input.keys("ArrowLeft", "ArrowRight"),
        Input.analog(Input.padAxis("LeftX"), { deadZone: 0.15 }),
        Input.touchAxis("x")
      )
    }
  }],
  view: (h, model) => h.circle("skater", { x: model.x, y: 90, radius: 8, fill: "teal" })
})
```

Mount with `yield* BrowserHost.mountEffect(screen, {}, canvas)`. Derive active profiles from the screen state and use `Input.rebind` for saved changes. For local multiplayer pass `{ players: 2 }` to the host and route profiles with `Input.pair`. For custom loops, `BrowserInput.open` from `arcadekit/browser` gives you one scoped reader. Its `sample` effect returns the controls and ordered commands for one tick. See [Gate Rush](https://github.com/lucasthevenet/arcadekit/blob/main/examples/input/input.ts) for a complete two-player example.

Capture a single scene or a full match with `yield* handle.checkpoint`. Resume that JSON checkpoint with `yield* Session.restore(game, json)` headlessly or `yield* BrowserHost.restore(screen, json, canvas)` in the browser.

Use `Save.define` from `arcadekit/save` for schema-checked profiles, settings and checkpoints. Provide `IndexedDB.layer("my-game")` in the browser or `Save.memory` for headless tests. Writes check the slot revision and keep the previous value for recovery.

Import `Replay` and `Snapshot` from `arcadekit/replay`. Attach `yield* Replay.record(handle)` inside a scope and capture a recording with `yield* recorder.stop`. Use `Replay.verify` to check every retained tick, `Replay.seek` to inspect one, and `Replay.branch` to try different inputs without running the original policies.

For local debugging, import `Inspector` from `arcadekit/inspector` and run `yield* Inspector.mount(handle, { open: true })` in a browser scope. Pause and step a browser host, inspect scenes, messages and ECS entities, or export the selected checkpoint and retained replay. With a manually stepped session, the overlay freezes its history while your game continues. Scope exit removes the overlay.

Open **Profile** to select a slow tick and inspect its ECS systems, display frames, memory and network counters. Supply `collisions.project` to draw Rapier geometry in screen coordinates. For a headless session, use `const profiler = yield* Profiler.attach(session)` and `yield* profiler.snapshot` from the same package. `Profiler.traffic()` measures successful transport packets without storing payloads. See the [profiling guide](https://github.com/lucasthevenet/arcadekit/blob/main/apps/docs/src/content/docs/guides/profiling.md) and [Peg Drop](https://github.com/lucasthevenet/arcadekit/blob/main/examples/profiling/profiling-view.ts).

A game is a root scene. Use `Scene.define(spec).logic({ init, update, step })` to define it. Return a new model from an update, or chain `$.evolve(patch).emit(fact)`. Emit a declared event for gameplay feedback or return `$.model` to ignore a request. A pause message can return `$.evolve({ paused: true })`. The parent selects its children from the model.

```ts
children: ({ model }) => ({
  race: model._tag === "Racing" && Scene.child(Race, {
    props: { runId: model.runId }, key: model.runId,
    status: model.paused ? "paused" : "active",
    onEmit: event => event._tag === "Finished" ? new ShowResults({ ticks: event.ticks }) : undefined
  }),
  pause: model._tag === "Racing" && model.paused && Scene.child(Pause, { props: {} })
})
```

The same name, scene and key keep the race alive. Pausing freezes it under the menu. A sleeping child is hidden too. The parent listens to child events through `onEmit`. Use a single callback or a handler for each event tag. Return a parent message or `undefined` to ignore the event. Here the parent's `update` handles `ShowResults` on the same tick.

Declare a persistent child once with `const arena = Scene.child(ArenaLogic, { props: { map: "training" } })` and `children: () => ({ arena })` on the definition. The parent can return `$.run(arena.join(matchmake(playlist)))`, `$.run(arena.cancelJoin())` or `$.run(arena.leave())`. Practice stays playable during the search. See [Slipstream](https://github.com/lucasthevenet/arcadekit/blob/main/examples/rally/rally.ts) for the complete flow and [Wind Relay](https://github.com/lucasthevenet/arcadekit/blob/main/examples/relay/relay.ts) for a lobby, a pausable race and results.

`Session.open` and `Session.restore` give you a manual driver. `Session.start` drives ticks automatically. Pass the same scene logic to sessions, replay and renderers. Attach a policy with `Race.pipe(Scene.withPolicy(SubmitResult))`, load data with `Scene.withPreparation` or provide a fixture with `Scene.withPrepared(data)`. Tick failures are reported as `Session.TickFailed`.

Browser, Canvas, Pixi, Three and Vgpu all use `view(h, model)`. Graphical views read `h.props`, `h.tick`, `h.size` and `h.lerp` and can return a single node, `null` or an ordered array mixing drawing nodes and child views.

For a tree on one canvas, use `Canvas.scene(root).make({ size, view: h => [h.children.race(Track), h.children.pause(Menu)] })`. Define each child view with `Canvas.scene(child).make({ view })`. The root owns the surface and clock. See [Wind Relay](https://github.com/lucasthevenet/arcadekit/blob/main/examples/relay/relay-canvas.ts).

Import `Browser` and `BrowserHost` from `arcadekit/browser`. Complete a view with `Browser.scene(logic).make({ view })`. Place a matching Canvas or Three.js screen with `h.viewport(Board)` alongside Effect UI elements. For a bound child, use `h.children.arena(Track)` and `h.children.arena(ArenaHud)` as in [Rally](https://github.com/lucasthevenet/arcadekit/blob/main/examples/rally/rally-track.ts). Multiple views share one game. Use `{ input: false }` on a secondary camera.

`BrowserHost.run(screen, props, element)` owns the session, renderer resources and input. Use `BrowserHost.mountEffect` for a scoped handle or `BrowserHost.attach(screen, session, element)` when the caller owns the clock and supplies continuous inputs.

Use `Multiplayer.define` from `arcadekit/multiplayer` with `maxPlayers`. It derives the layout and player messages from the scene. Supply the ordered roster at match startup or use `Multiplayer.bind` for manual peers. Declare requests once with `Message.player`. The update receives `player.slot`. The ticket from `yield* session.player.send(message)` confirms the processing tick. Observe events or state for the outcome. Expiration and closure fail the wait. Only the authority runs policies.

Compose scenes on the same clock with named `Scene.child` bindings. Map child events to parent messages with `onEmit`. For multiple players in a scene, key a `Scene.simulation` by `Player.Id` so each member of the roster gets its own node and its own controls; state that outlives a member is banked by the scene above it. Hold a member for one caller with `host.admit({ player })` from `arcadekit/server` and attach its link with `Seat.serve`. Limit each connection to a public and private view with `Replica.define(...).make({ shared, owner })`. The [relay](https://github.com/lucasthevenet/arcadekit/blob/main/examples/players/arena.ts) supports local play and up to 64 connected players. Run `pnpm run bench:rollback` for [capacity measurements](https://github.com/lucasthevenet/arcadekit/blob/main/bench/rollback.md).

Use `ServerHost.start` from `arcadekit/server` for a dedicated fixed-tick authority, or `ServerHost.open` for manual steps. `Transport` from `arcadekit/transport` supports bounded WebSocket and in-memory connections. Acquire a member with `yield* server.claim()` and run `member.serve(connection)` per peer. On each player's device, `ClientHost.join(definition, assignment)` acquires the connection, validates the snapshot and drives prediction within `maxPrediction`. `read` and `changes` select confirmed state. Use `client.prediction` for network observations. [Rally Bay](https://github.com/lucasthevenet/arcadekit/blob/main/examples/server/server-node.ts) shows two browsers sharing one Node host.

Use `SessionAuth` from `arcadekit/rooms` to verify sessions. Implement matchmaking, invitations and reconnect policy in application code using `SessionHost.host` and `host.admit`, which hold one member of the match per membership. [Windward Cup](https://github.com/lucasthevenet/arcadekit/blob/main/examples/rooms/rooms-service.ts) shows how a lobby starts a dedicated server and recovers a player connection.

Use `Replica` and `Interest` from `arcadekit/replication` to send each connection a filtered view of confirmed state. [Lantern Reef](https://github.com/lucasthevenet/arcadekit/blob/main/examples/replication/replication.ts) combines acknowledged deltas, interpolated positions, sonar range and private collection targets. Pass the projection to `SessionHost` as `replication`, which then serves every connection a view of its own member and never the committed tree. Show what arrives with `Session.replica`.

Import `Story`, `Property`, `TestDevices`, `TestNetwork` and `Leaks` from `arcadekit/testing` to write scene assertions, shrink generated inputs, simulate device events and packet faults, and verify cleanup after scope exit. [Echo Pass](https://github.com/lucasthevenet/arcadekit/blob/main/examples/testing/testing.ts) runs the same checks in Node and a browser.

See the [Arcadekit guides](https://github.com/lucasthevenet/arcadekit/tree/main/apps/docs/src/content/docs/guides/) and [examples](https://github.com/lucasthevenet/arcadekit/tree/main/examples) for scene composition, scoped sessions, rendering and testing.
