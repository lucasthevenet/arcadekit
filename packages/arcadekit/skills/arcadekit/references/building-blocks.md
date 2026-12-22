# Implement scene rules

Import `Scene`, `Actions`, `Message` and `Event` from `arcadekit` and `Schema` from `effect`. Let TypeScript infer the types. The contract types every handler, test and view that uses it.

## Name the actions

An action is a control with a name and default bindings. `Actions.actions(group, { ... })` declares a group. Use an axis for a value from -1 to 1 and a button for anything on or off. Two scenes may use the same action, and one physical key may serve several.

```ts
// src/run/controls.ts
import { Actions } from "arcadekit"

const left = { x: 0, y: 0, width: 0.5, height: 1 }
const right = { ...left, x: 0.5 }

export const Boat = Actions.actions("boat", {
  steer: Actions.axis([
    Actions.keys("ArrowLeft", "ArrowRight"), Actions.padAxis("LeftX"), Actions.pointer("x", { zone: left })
  ]),
  lamp: Actions.button([Actions.key("Space"), Actions.pad("South"), Actions.press({ zone: right })])
})
export const Menu = Actions.actions("menu", {
  confirm: Actions.button([Actions.key("Enter"), Actions.pad("South")]),
  switch: Actions.button([Actions.key("Tab"), Actions.pad("Right")]),
  pause: Actions.button([Actions.key("Escape"), Actions.pad("Start")])
})
```

A pointer axis reads the position inside its zone. Zones are fractions of the surface. Read [Input and local players](https://arcadekit.dev/guides/input/).

## Declare the contract

`Scene.simulation(options)` declares rules everybody shares. `Scene.local(options)` declares a scene of one machine. Every field but `name` is optional.

| Field | Purpose |
| --- | --- |
| `name` | A stable name. Checkpoints, handlers under `on` and replays use it. |
| `key` | Makes the scene a collection, one per key. With `Player.Id`, each belongs to that player. |
| `props` | A schema for what the parent passes in |
| `model` | A synchronous schema for the state. Use `Schema.Struct` for records, `Schema.Int` for counts, `Schema.Finite` for positions and a `Schema.Union` of tagged structs for phases. |
| `input` | The actions this scene listens to, under the names its handlers use |
| `messages` | The message classes the scene handles, timers included |
| `events` | The facts it can emit |
| `shares` | What other scenes read, as a function of model and props. Without it nobody can read this scene. |
| `captures` | Actions that nothing outside this scene's subtree receives while it exists, or `"all"` |
| `invariants` | Conditions on model, props and world that hold after every tick, by name |
| `world` | An [ECS world](./worlds.md) for this scene. Simulations only. |

| Declaration | Use |
| --- | --- |
| `Message.make(tag, { input })` | A request between scenes, or a timer. A player cannot send it to a simulation. |
| `Message.player(tag, { input })` | A request a player may send to a simulation. The handler knows who as `$.player`. |
| `Message.authority(tag, { input })` | A fact only the server or the local host may submit, such as a service's answer |
| `Event.make(tag, fields)` | Something that happened |

```ts
// src/run/Run.ts
import { Schema } from "effect"
import { Event, Message, Scene } from "arcadekit"
import { Boat } from "./controls.ts"
import { beacons, CourseId, fogTick, lampTarget, RunModel } from "./Course.ts"

export class BeaconLit extends Event.make("BeaconLit", { index: Schema.Int }) {}
export class OutOfReach extends Event.make("OutOfReach", { targetX: Schema.Finite }) {}
export class RunEnded extends Event.make("RunEnded", {
  course: CourseId, ticks: Schema.Int, cleared: Schema.Boolean
}) {}
class FogClosed extends Message.make("FogClosed") {}

export const Run = Scene.simulation({
  name: "Run",
  props: Schema.Struct({ course: CourseId }),
  model: RunModel,
  input: { steer: Boat.steer, lamp: Boat.lamp },
  messages: [FogClosed],
  events: [BeaconLit, OutOfReach, RunEnded],
  invariants: { OnCourse: ({ model }) => model.x >= 40 && model.x <= 280 }
})
```

Read [A first scene](https://arcadekit.dev/guides/scene/) and [Messages and events](https://arcadekit.dev/guides/messages/).

## Write the logic

```ts
// src/run/Run.ts, continued
export const RunLogic = Run.logic({
  init: $ => {
    $.after("fog", fogTick, new FogClosed())
    return { x: 40, lit: 0, finishedAt: null }
  },
  update: {
    FogClosed: $ => $.evolve({ finishedAt: $.tick })
      .emit(new RunEnded({ course: $.props.course, ticks: $.tick, cleared: false }))
  },
  press: {
    lamp: $ => {
      const { props: { course }, model, tick } = $
      const target = lampTarget(course, model)
      if (!target) return $
      if (!target.inReach) return $.emit(new OutOfReach({ targetX: target.x }))
      const lit = $.evolve({ lit: model.lit + 1 }).emit(new BeaconLit({ index: model.lit }))
      if (model.lit + 1 < beacons[course].length) return lit
      return lit.evolve({ finishedAt: tick }).cancel("fog")
        .emit(new RunEnded({ course, ticks: tick, cleared: true }))
    }
  },
  step: $ => $.model.finishedAt !== null ? $
    : $.evolve({ x: x => Math.max(40, Math.min(280, x + $.input.steer * 120 * $.dt)) })
})
```

| Handler | Runs |
| --- | --- |
| `init` | Once, when the scene is created. Return the first model. It can start timers with `$.after` and fill the world. |
| `children` | After every commit. Return the child scenes this state needs. See [Compose the game](./runtime.md). |
| `press` | On the tick a button goes down |
| `update` | For each message, by tag. The second argument is the message. |
| `on` | For each event of a scene in `uses`, by scene and tag |
| `step` | Once per tick |

Every handler gets `$` and returns a transition.

- `$.model`, `$.props`, `$.input`, `$.tick` and `$.dt` describe the moment. A button in `$.input` tells whether it is held, so use `press` for something that should happen once.
- `$.evolve({ field: value })` changes fields. A function receives the previous value. `$.set(model)` replaces the model, which is how a tagged union changes phase.
- `.emit(event)`, `.after(key, ticks, message)`, `.cancel(key)` and `.send(Other, message)` chain in any order. Return the last link. Dropping one is an error.
- `$.random()` draws from this scene's own stream. A scene that draws more never changes another scene's numbers. Give cosmetic effects separate randomness in the view.
- In a local scene, `.run(effect)` starts an Effect. If it succeeds with a message of this scene, that message comes back to `update`.

On the last light, `BeaconLit` is emitted before `RunEnded`. A second press finds no target and changes nothing. On an early finish the lamp cancels the fog.

## Follow a tick in order

1. Every scene has its first turn, parents before children. Within a scene, due timers run in key order, then player messages in the order they were sent, then presses, then `step`. A scene with a world runs its systems between them. See [world phases](./worlds.md).
2. Messages and events sent so far are delivered. Handlers may send more, and rounds repeat until nothing is left.
3. Children are selected again, every model is checked against its schema and `invariants`, and the tick commits. A failure keeps the previous commit.

Each handler sees the model the previous one left. A read of another scene sees it as it was when the round began, so the order of scenes never matters. On the deadline tick, the fog timer runs before the lamp press, so the press finds the run finished.

A timer is due `ticks` ticks after it was set. Setting a key again replaces it. A timer that should repeat sets itself again in its own handler.

Read [Timers and random numbers](https://arcadekit.dev/guides/time/) and [Test gameplay](./testing.md).
