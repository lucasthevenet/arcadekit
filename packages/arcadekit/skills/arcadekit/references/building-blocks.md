# Implement scene rules

Import `Scene`, `Input` and `Message` from `arcadekit` and `Schema` from `effect`. Let TypeScript infer the types. The contract types every handler, test and view that uses it.

## Name the actions

An action is something a player can do. `Input.actions(group, { ... })` declares a group of them. Write the names of groups and actions in PascalCase.

| Kind | Use |
| --- | --- |
| `Input.axis([...sources])` | A value from -1 to 1, such as steering |
| `Input.button([...sources])` | Anything on or off. Leave out the sources for a button that is only on the page. |
| `Input.choice({ fields })` | Something with data, such as the item to buy. Only the page or a local scene makes one, as `Shop.Buy({ item })`. |

Two scenes may use the same action, and one physical key may serve several.

```ts
// src/run/controls.ts
import { Input } from "arcadekit"

const left = { x: 0, y: 0, width: 0.5, height: 1 }
const right = { ...left, x: 0.5 }

export const Boat = Input.actions("Boat", {
  Steer: Input.axis([
    Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX"), Input.pointer("x", { zone: left })
  ]),
  Lamp: Input.button([Input.key("Space"), Input.pad("South"), Input.press({ zone: right })])
})
export const Menu = Input.actions("Menu", {
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Switch: Input.button([Input.key("Tab"), Input.pad("Right")]),
  Pause: Input.button([Input.key("Escape"), Input.pad("Start")])
})
```

A pointer axis reads the position inside its zone. It follows a resting mouse too, so give an on-screen stick `hover: false`. Zones are fractions of the surface. Read [Input and local players](https://arcadekit.dev/guides/input/).

## Declare the contract

`Scene.simulation(options)` declares rules everybody shares. `Scene.local(options)` declares a scene of one machine. Every field but `name` is optional.

| Field | Purpose |
| --- | --- |
| `name` | A stable name. Checkpoints, replays and the `on` of other scenes use it. |
| `key` | Makes the scene a collection, one per key. With `Player.Id`, each belongs to that player. |
| `props` | A schema for what the parent passes in |
| `model` | A synchronous schema for the state. Use `Schema.Struct` for records, `Schema.Int` for counts, `Schema.Finite` for positions and a `Schema.Union` of tagged structs for phases. |
| `input` | What a player can do here. Pass a whole group, or a record of actions under the names its handlers use. |
| `accepts` | The messages other scenes, its own timers and its own effects may tell it |
| `emits` | The messages it tells whoever listens |
| `shares` | What other scenes read, as a function of model and props. Without it nobody can read this scene. |
| `captures` | Actions that nothing outside this scene's subtree receives while it exists, or `"all"` |
| `invariants` | Conditions on model, props and world that hold after every tick, by name |
| `world` | An [ECS world](./worlds.md) for this scene. Simulations only. |

| Declaration | Use |
| --- | --- |
| `Message.make(tag, fields)` | What scenes tell each other, a timer included. The contract says which way it goes: a request is in `accepts`, an outcome is in `emits`. |
| `Message.authority(tag, fields)` | What only the server or the local host may submit, such as a service's answer. It goes in `accepts`. |

A player never sends a message. What a player does is input.

```ts
// src/run/Run.ts
import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Boat } from "./controls.ts"
import { beacons, CourseId, fogTick, lampTarget, RunModel } from "./Course.ts"

export class BeaconLit extends Message.make("BeaconLit", { index: Schema.Int }) {}
export class OutOfReach extends Message.make("OutOfReach", { targetX: Schema.Finite }) {}
export class RunEnded extends Message.make("RunEnded", {
  course: CourseId, ticks: Schema.Int, cleared: Schema.Boolean
}) {}
class FogClosed extends Message.make("FogClosed") {}

export const Run = Scene.simulation({
  name: "Run",
  props: Schema.Struct({ course: CourseId }),
  model: RunModel,
  input: Boat,
  accepts: [FogClosed],
  emits: [BeaconLit, OutOfReach, RunEnded],
  invariants: { OnCourse: ({ model }) => model.x >= 40 && model.x <= 280 }
})
```

Read [A first scene](https://arcadekit.dev/guides/scene/) and [Handle input and messages](https://arcadekit.dev/guides/messages/).

## Write the logic

```ts
// src/run/Run.ts, continued
export const RunLogic = Run.logic({
  init: $ => {
    $.after("fog", fogTick, new FogClosed())
    return { x: 40, lit: 0, finishedAt: null }
  },
  on: {
    FogClosed: $ => $.evolve({ finishedAt: $.tick })
      .emit(new RunEnded({ course: $.props.course, ticks: $.tick, cleared: false })),
    Lamp: $ => {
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
    : $.evolve({ x: x => Math.max(40, Math.min(280, x + $.input.Steer * 120 * $.dt)) })
})
```

| Handler | Runs |
| --- | --- |
| `init` | Once, when the scene is created. Return the first model. It can start timers with `$.after` and fill the world. |
| `children` | After every commit. Return the child scenes this state needs. See [Compose the game](./runtime.md). |
| `on` | When something happens |
| `step` | Once per tick |

Everything that happens has one entry in `on`.

| Entry in `on` | Runs |
| --- | --- |
| `Lamp: $ => ...` | On the tick a player presses the button `Lamp` of `input` |
| `Buy: ($, { item }) => ...` | For each choice `Buy` of `input`, with its data |
| `FogClosed: ($, message) => ...` | For each message in `accepts`, by tag |
| `Run: { RunEnded: ($, message) => ... }` | For each message the scene `Run` emits, when `Run` is in `uses` |

Every message in `accepts` needs a handler. Input and other scenes are optional. The names in one `on` must differ, so a scene that uses `PauseMenu` can still have a button `Pause`.

Every handler gets `$` and returns a transition.

- `$.model`, `$.props`, `$.input`, `$.tick` and `$.dt` describe the moment. A button in `$.input` tells whether it is held, so use `on` for something that should happen once. A handler of input also gets `$.player`, or `$.seat` in a local scene.
- `$.seats` has one `{ slot, player, input }` per member in slot order, with that member's own controls. Read it in a scene that all players share, where `$.input` holds the strongest value of any of them.
- `$.evolve({ field: value })` changes fields. A function receives the previous value. `$.set(model)` replaces the model, which is how a tagged union changes phase.
- `.emit(message)`, `.after(key, ticks, message)`, `.cancel(key)` and `.send(Other, message)` chain in any order. Return the last link. Dropping one is an error.
- `$.random()` draws from this scene's own stream. A scene that draws more never changes another scene's numbers. Give cosmetic effects separate randomness in the view.
- In a local scene, `.run(effect)` starts an Effect. If it succeeds with a message this scene accepts, that message comes back to `on`. `.press(input)` does what the player could do themselves.

On the last light, `BeaconLit` is emitted before `RunEnded`. A second press finds no target and changes nothing. On an early finish the lamp cancels the fog.

## Follow a tick in order

1. Every scene has its first turn, parents before children. Within a scene, due timers run in key order, then input, player by player in the order the contract lists it, then `step`. A scene with a world runs its systems between input and `step`. See [world phases](./worlds.md).
2. What scenes sent and emitted so far is delivered. Handlers may send more, and rounds repeat until nothing is left. `step` does not run again.
3. Children are selected again, every model is checked against its schema and `invariants`, and the tick commits. A failure keeps the previous commit.

Each handler sees the model the previous one left. A read of another scene sees it as it was when the round began, so the order of scenes never matters. On the deadline tick, the fog timer runs before the lamp press, so the press finds the run finished.

A timer is due `ticks` ticks after it was set. Setting a key again replaces it. A timer that should repeat sets itself again in its own handler.

Read [Timers and random numbers](https://arcadekit.dev/guides/time/) and [Test gameplay](./testing.md).
