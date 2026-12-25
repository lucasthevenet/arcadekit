---
title: "Upgrade from alpha 2"
topics: [core, browser, server]
---

This release replaces the scene runtime. A game is now one tree of scenes. A scene is a **simulation**, which every machine runs and agrees on, or **local**, which exists on one machine. [Compose scenes](/guides/composition/) explains the two.

Every game needs edits. Saves, recordings and network packets from earlier versions are refused, so finish running matches and drop old recordings before you deploy. Checkpoints use format 5, recordings use format 10 and peers speak wire version 10.

The tables list the names from the main branch before this change. Where the published `1.0.0-alpha.2` used another name, [the last section](#names-only-alpha-2-had) has it.

The math, spatial, navigation, camera, animation, timeline, particle, inventory, dialogue, quest, progression and turn modules did not change.

## Move one game

1. Turn each `Scene.define` into `Scene.simulation` or `Scene.local`. Rules, physics and anything a replay must reproduce go into a simulation. Menus, HUDs, dialogs, loading and sound go into a local scene.
2. Declare what a player can do as named actions beside the scene that handles them, requests with data included. Delete the layouts and the profiles on views.
3. Add a local root that selects the simulation with `Session.local`, or with `Session.online` for a match. `Browser.game(View)` makes that root for a page with nothing else on it.
4. Replace `BrowserHost.run` with `Browser.run`, `Session.open` with `Session.run` and the match hosts with `SessionHost`.
5. Move tests to `Story`.

Here is a small game after the move.

```ts
import { Effect, Schema } from "effect"
import { Input, Scene } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"

// Was: input: Input.layout({ turn: Input.button() }) and profiles on the view
const Pad = Input.actions("Court", { Turn: Input.button([Input.key("Space"), Input.press()]) })

// Was: Scene.define({ name, clock: Tick.fixed(60), model, ... })
const Court = Scene.simulation({
  name: "Court", input: Pad, model: Schema.Struct({ y: Schema.Finite, speed: Schema.Finite })
})
const CourtLogic = Court.logic({
  init: () => ({ y: 90, speed: 2 }),
  on: { Turn: $ => $.evolve({ speed: speed => -speed }) },
  step: $ => $.evolve({ y: y => Math.max(20, Math.min(160, y + $.model.speed)) })
})

const CourtView = Canvas.scene(CourtLogic).make({
  size: [320, 180],
  view: h => h.rect("paddle", { x: 12, y: h.lerp(m => m.y) - 20, width: 6, height: 40, fill: "teal" })
})

// Was: BrowserHost.run(CourtView, {}, element). The host owns the clock now, 60 ticks a second by default.
const play = (element: Element) => Effect.scoped(Browser.run(Browser.game(CourtView), element, { actions: [Pad] }))
```

## Scenes

| Before | Now |
| --- | --- |
| `Scene.define({ name, clock, model })` | `Scene.simulation({ name, model })` or `Scene.local({ name, model })` |
| `clock` on the scene | `clock` on the host, or `dt` on `Session.run` and `SessionHost.host` |
| `children: ({ model }) => ({ race: Scene.child(Race) })` on the contract | `children` on the logic. Return `false` for a child that should not exist. |
| `messages: [Slow]` on the contract | `accepts: [Slow]` for what other scenes, timers and effects tell this one. What a player asks for is [input](#input). |
| `events: [Finished]` on the contract, `Event.make` | `emits: [Finished]`, `Message.make` |
| `Message.make("Slow", { input: { ticks } })` | `Message.make("Slow", { ticks })` |
| `update: { Slow: ... }` on the logic | `on: { Slow: ... }` |
| `Scene.child(Race, { onEmit })` | `uses: [Race]` with `on: { Race: { Finished: ($, message) => ... } }` |
| `state.children.race` | `$.get(Race)`, which returns what the contract `shares` |
| `status: "paused"` on a child | `frozen` on `Session.local`, or a scene that `captures` controls. See [pausing](/guides/composition/#pause-with-a-scene-that-captures). |
| `Scene.withPreparation` | A local scene loads with `$.run` and passes the result as `props` |
| `Scene.withPolicy` | `policies` on `Browser.run`, `Session.run` or `SessionHost.host` |
| `$.every(key, ticks, message)` | `$.after(key, ticks, message)`, set again by the message's own handler |
| `$.random.for(key)` | `$.random()`. Give a draw that must not move another one its own scene. Systems keep the keyed form. |
| `subscriptions` | `$.watch(key, stream)` and `$.unwatch(key)` in a local scene |
| `arena.join(effect)`, `Session` handles as children | `Session.online(logic, { room })` as a child, with a `Session.Transport` layer |
| `Game`, `Roster` | Removed. The root scene and `Session` options take their place. |

A press used to submit a message. Now it is input, like everything a player does. `on` handles it by the control's name, and `$.input` reads it in `step`. A request that carries data is an `Input.choice`, and an HTML button raises either one. Messages remain for what scenes, timers and effects tell a scene. [Handle input and messages](/guides/messages/) has the whole picture.

## Input

| Before | Now |
| --- | --- |
| `Input.layout({ turn: Input.button() })` with `profiles` | `Input.actions("Court", { Turn: Input.button([Input.key("Space")]) })` |
| `Message.make("Play", { input: { card } })` that a player sent | `Play: Input.choice({ card })` in `Input.actions` |
| `Input.vector()` | Two axes. Clamp the pair in the scene when diagonals must not be faster. |
| `onPress`, `triggers` on a view | `on: { Turn: $ => ... }` on the logic |
| `Input.mouse()`, `Input.touch()` | `Input.press({ device: "mouse" })`, `Input.press({ device: "touch" })` |
| `Input.touchAxis(axis, zone)` for a stick on the screen | `Input.pointer(axis, { zone, hover: false })`, which a resting mouse does not move |
| `Input.any(a, b)`, `Input.strongest(a, b)` | List both sources |
| `Input.analog(source, options)` | `deadZone` and `curve` on `Input.padAxis` |
| `Input.touch(zone)`, `Input.touchAxis(axis, zone)` | `zone` on `Input.press` and `Input.pointer`, in fractions of the mounted element |
| `$.inputOf(id)`, `$.player.input` | A scene keyed by `Player.Id` reads its own player in `$.input`. A scene that all players share reads each player's from `$.seats`. A system lists its controls in `actions` and reads each player's from `seats`. |
| Profile selection and patches | `Input.Bindings`, a local scene you read and message. See [rebinding](/guides/input/#rebind-controls). |

## Views

| Before | Now |
| --- | --- |
| `BrowserHost.run(view, props, element)` | `Browser.run(view, element, { actions, seats })` |
| `BrowserHost.attach` | `Browser.attach`, whose handle also pauses and steps the clock |
| `h.viewport(Track)` inside HTML | Unchanged |
| `h.children.race(Track)` | Unchanged. `h.children.boats.each(Boat)` draws every child of a list. |
| `h.local` with `Browser.scene(logic, { model })` | A local scene the view adds with `h.place(View)` |
| `h.viewport(Track, { input: false })` | `pointer-events: none` in CSS |

Canvas, Pixi, Three and vgpu views keep their drawing commands and `make({ size, view })`. They no longer take `profiles`. A renderer view reads actions from `h.input` and an HTML view reads them from `h.actions`, because `h.input` is an HTML element there. All panels of one `Vgpu.configure` now share a device, so what you create in its `beforeRender` no longer goes with its panel. Use [`Vgpu.resource`](/guides/renderers/#run-compute-and-offscreen-passes-in-vgpu) for that.

A custom renderer no longer implements `resize`. Its `open` receives the size once.

## Sessions and tests

| Before | Now |
| --- | --- |
| `Session.open(logic, props)` | `yield* Session.run(Session.local(logic, { props }))` |
| `Session.restore(logic, checkpoint)` | `yield* Session.run(Session.local(logic, { resume: checkpoint }))` |
| `session.step(frame)` | `session.tick({ [player]: frame })` |
| `scene.initial()`, `scene.step(state)` | `const story = yield* Story.simulate(logic)` and `story.tick()` |
| `Replay.record`, `Replay.branch` | `record: true` on `Session.run`, then `Replay.run` with `at` and `seek` |
| `session.player.send` with a receipt | `session.press(player, input)`. Read the outcome from the model or from a confirmed message. |
| `Policy.onConfirmed` with `({ event })` | `({ message })` |

`Session.run`, `Story.simulate` and `Story.scene` are Effects, for every game and not only for one with physics. Write `yield*` before the call inside an `Effect.gen`. The session or story you get works as before, so `story.tick()` stays a plain call and `session.tick()` stays an Effect.

- Turn a plain `it("...", () => { ... })` into `it.effect("...", () => Effect.gen(function*() { ... }))` from `@effect/vitest`.
- In a script with no Effect program, use `Effect.runSync(Story.simulate(logic))`.
- `Session.run` fails with `Session.InvalidCheckpoint` when it cannot open `resume` or `checkpoint`. It used to throw.

In a tree, `$.checkpoint("race")` reads the checkpoint of a session the scene selected. [Save and resume](/guides/save/) shows the whole round trip.

## Entities

A rule and its state are now one behavior, an entity lists what it has, and a scene lists its entities. `arcadekit/ecs` is gone. Everything comes from `arcadekit`.

```ts
// Was: a Rate component, a query, a system, a prefab and a world that registered them
const Spin = Behavior.make("Spin", {
  state: { rate: Field.f32(1) },
  write: { heading: Heading },
  step: ({ state, heading, dt }) => { heading.angle += state.rate * dt }
})
const Coin = Entity.make("Coin", { has: { at: Position, heading: Heading, spin: Spin } })
const Room = Scene.simulation({ name: "Room", entities: [Coin] })
```

1. Turn each `Prefab.make(name, parts)` into `Entity.make(name, { has: parts })`. Put what is attached later in `can`.
2. Turn each system that visits its entities one by one into a behavior, and list it in `has` of the entities it is for. Keep a rule between many entities as `System.make(name, { queries, step })`.
3. Replace `world: World.define(…)` with `entities` and `systems` on the scene. Components, resources and relations are found through them.

| Before | Now |
| --- | --- |
| `Component.struct(name, fields)`, `Component.tag(name)` | `Component.make(name, fields)`, `Component.make(name)` |
| `System.define(name, { query }).make(({ rows }) => …)` | `System.make(name, { queries: { things: … }, step: ({ queries }) => … })` |
| `$.resources.wind`, `$.queries` with `query` and `rows` | `$.wind`, always `queries` |
| `Phase.motion` | `"motion"`. `input`, `decisions` and `commit` are gone. |
| `System.before`, `System.after`, `System.group` | `before` and `after` in the options, or `change` |
| `System.every(3)`, `System.when(test)` | `every: 3`, a condition in the rule |
| `commands: true` | Nothing. A rule that spawns lists the kinds in `spawns`. |
| `actions`, `seats` | `input`. A behavior has the controls of the player its entity belongs to. |
| `sends` and `emits` of a system | `emits`. The scene lists the message in `accepts` or in `emits`. |
| `get(id, C)` with an `Option` | The value, or `undefined` |
| `Entity.Entity`, `Entity.Ref`, `Entity.ref(id)`, `resolve(ref)` | `Entity.Id`, which is plain data. Ask `has(id)`. |
| `Course.commands(view, edit)` | `World.make({ entities }).edit(view, change)` |
| `Body.prefab`, `Body.at(body, place)` | `has: Body.parts(body)`, then `pose` and `velocity` in the spawn |
| `Behavior` of `arcadekit/ai` | `BehaviorTree` |

## Physics

The core now describes the physics, and Rapier is a layer that the program provides once.

```ts
// Was: const physics = yield* Rapier2D.make({ substeps: 2 }), with the scene built after it
const physics = Physics2D.define({ substeps: 2 })
const Drop = Scene.simulation({ name: "Drop", entities: [Ball], systems: [physics] })
const DropLogic = Drop.logic({ init: ({ world }) => { world.spawn(Ball, { pose: { x: 0, y: 3 } }) } })

const play = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(DropLogic))
  yield* session.tick()
}).pipe(Effect.provide(Rapier2D.layer))
```

1. Replace each `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`.
2. Move the scene, its logic and its views to the top of the module. Remove the function or the Effect that only passed the physics in.
3. Provide `Rapier2D.layer` where the program runs. It takes no options.
4. Remove `"Rapier2D"` from the `before` and `after` of your systems. The solver has a phase of its own.

The same steps apply to 3D. These names changed as well.

| Before | Now |
| --- | --- |
| `Physics2D.Integration` | `Physics2D.Definition` |
| `Physics.withContacts`, `Physics.withDiagnostics` | Removed. The core adds contacts and diagnostics to every solver. |
| A solver of your own as a set of systems | A layer that provides [`Physics2D.Engine`](/guides/physics2d/#use-another-solver) |
| `plan.capture(state)`, `plan.restore(json)`, `plan.digest(state)` | `session.checkpoint()`, and `resume` in `Session.local`. |
| `Plugin.contract(plan, state)` | `story.checkpoint()` and `story.restore(checkpoint)` in a test. |

Checkpoints and recordings of a scene with physics from an earlier version do not load. Everything else in a checkpoint keeps its format.

## Multiplayer

| Before | Now |
| --- | --- |
| `Multiplayer.rollback`, `Multiplayer.define`, `ServerHost.open` | `SessionHost.host(Session.online(logic, { room, seats }), { match, signature })` |
| `ServerHost.start` | The same host with `SessionHost.pace(host)` |
| `Seats.make`, `server.claim`, `member.serve` | `host.admit({ player })` and `seat.serve(connection)` |
| `ClientHost` in a page | A `Session.online` child and a `Session.Transport` layer |
| `ClientHost` without a page | `SessionHost.join(logic, connection, { match, signature, player })` |
| `prediction` and `lead` on a client host | `h.links.<child>` in a view and `session.progress()` on a session |
| `Player.RosterChanged` | Key a scene by `Player.Id`. It opens when the player joins and closes when they leave. |
| `WorkerHost` | A session host in the worker. See [worker simulation](/guides/worker/). |

The imports `arcadekit/client`, `arcadekit/multiplayer`, `arcadekit/worker` and `arcadekit/ui` are gone.

`SessionHost.join` leaves the clock to you. `advance` keeps the peer ahead of the room by the lead it measures, and a tree does this for its own sessions. The name of the match is the name of the room, so a random id per process no longer works.

## What has no replacement

- Chords, trigger thresholds and pointer deltas as sources. Read the sampled actions and combine them in the scene.
- Rebinding an axis by listening for a key. Send `Input.Rebind` with the sources instead.
- Deadlines on a request. A press or a choice that reaches the authority late happens in the next open tick.
- Drawing from a worker onto an `OffscreenCanvas`. The worker runs the match and the page draws it.
- Interpolation settings of a replica. A view uses `h.lerp`.
- One subtree that stops while its siblings go on. Freeze the whole session, or skip the work in `step`.

## Names only alpha 2 had

| Alpha 2 | Now |
| --- | --- |
| `Action.make` and `actions` | `Input.button` or `Input.choice` for what a player asks for, listed in `input`. `Message.make` for what a scene asks for, listed in `accepts`. |
| `decide` and `evolve` on the logic | `on`. One handler changes the model and emits what happened. |
| `Rejection` | Emit a message, or leave the model as it is |
| `Scene.replace`, `Scene.push`, `Scene.pop`, `Scene.parallel` | `children` on the logic, selected from the model |
| `Route.on` | `on` in the scene that decides, which changes the model that `children` reads |
| `Game.open`, `Game.restore`, `Game.withPolicy` | `Session.run`, `resume` and `policies` |

## Names only earlier snapshots had

If you already moved a game to a snapshot of this release, these are the names that changed after it.

| Snapshot | Now |
| --- | --- |
| `update`, `press` and `on` on the logic | One `on` |
| `messages` and `events` on the contract | `accepts` and `emits` |
| `Event.make("Finished", { ticks })` | `Message.make("Finished", { ticks })` |
| `Message.make("Slow", { input: { ticks } })` | `Message.make("Slow", { ticks })`, and `Message.authority` alike |
| `Message.player("Play", { input: { card } })` in `messages` | `Play: Input.choice({ card })` in `Input.actions`, listed in `input` |
| `$.send(Race, new Boost())` from a local scene to a simulation | `$.press(Pad.Boost)`, or a button of the page that raises `Pad.Boost` itself |
| `session.send(player, Race, new Boost())` | `session.press(player, Pad.Boost)`, and `session.submit(Scene, message)` for a `Message.authority` |
| `story.submit(player, Race, new Boost())`, `story.events` | `story.raise(player, Pad.Boost)`, `story.emitted` |
| `messages` and `events` on an ECS system | [`emits`](#entities) |
| `events` on a statechart | `accepts` |
| `messages` on `Replica.define` | `input`, with the choices a view may make |
| `post` and `maxMessages` of `Property` | `choice` and `maxChoices` |
| `$.get(Race)`, `$.all(Boat)`, `h.get(Race)` and `h.all(Boat)` in a local scene, for what an online session predicts | `$.predicted.get(Race)` and so on. Without `predicted` they read what the session has confirmed. |
| `h.place(Banner)` in a view of an online session, which started a scene for a prediction | The scene starts and stops with what the session has confirmed. Draw what must react at once in the view itself. |

Names of controls and their groups are now written in PascalCase. Nothing enforces it. Stored bindings and recordings hold the old names, so they are lost when you rename a control.
