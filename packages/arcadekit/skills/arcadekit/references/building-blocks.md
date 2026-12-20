# Implement scene rules

Import `Scene`, `Tick`, `Input`, `Message` and `Event` from `arcadekit` and `Schema` from `effect`. Use the scene's concrete inferred type throughout so TypeScript can check the handlers, bindings and tests against the same contract.

## Declare the scene

`Scene.define(spec).logic(program)` produces a reusable scene. Define it once and create an independent state for each run. For steering alone, start with `input`, `init` and `step`. Add messages and their outcomes when the player can make a discrete request.

| Field in `spec` | Purpose |
| --- | --- |
| `name`, `clock` | A stable name and `Tick.fixed(hz)`. Composed scenes share a tick rate. |
| `model` | A synchronous schema for committed state. Use `Schema.Struct` for records, `Schema.Int` for counts, `Schema.Finite` for positions and `Schema.Array` for collections. |
| `props`, `prepared` | Optional schemas for caller-supplied settings and data prepared before initialization |
| `input` | Named continuous controls from `Input.axis()` and `Input.button()` |
| `messages` | The message classes that the scene accepts, including scheduled messages |
| `events` | All outward facts, shared by update handlers and the simulation step. |
| `world` | An optional [ECS world plan](./worlds.md) |
| `version` | A compatibility boundary for [checkpoints](./persistence.md) |

In `program.init(ctx)`, return a fresh model. Use `ctx.props`, `ctx.prepared`, seeded randomness and the writable world as needed. A direct call to `scene.initial(props, options)` starts at tick zero. Pass `{}` for absent props. Options can include `seed` and must include `prepared` when its schema is declared.

The [course model](./modeling.md) belongs to a single run. The harbor passes the course ID on entry. Both the solo campaign and an online match use this definition.

```ts
// src/run/Run.ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { beacons, CourseId, fogTick, hz, lampTarget, RunModel } from "./Course.ts"
import { BeaconLit, CloseCourse, LightBeacon, OutOfReach, RunClosed, RunEnded } from "./Run.messages.ts"

const race = Scene.define({
  name: "Run", clock: Tick.fixed(hz),
  props: Schema.Struct({ course: CourseId }),
  model: RunModel,
  input: Input.layout({ move: Input.axis() }),
  messages: [LightBeacon, CloseCourse],
  events: [BeaconLit, RunEnded, OutOfReach, RunClosed]
})
```

Read [A first scene](https://arcadekit.dev/guides/scene/).

## Define messages and handlers

Declare message classes by extending the corresponding factory. Use stable, distinct tags. Supply a record of Effect schema fields for a payload. Register the classes and send instances.

| Declaration | Handler in `make` |
| --- | --- |
| `Event.make(tag, fields)` | Emit a fact with `$.emit(event)` for a parent, policy or observer. |
| `Message.make(tag, { input })` | Implement `update[tag]($, message)` synchronously. Use `Message.player` for an authenticated request. |

Omit unused fields. The message's `input` describes its payload. The scene's `input` describes held controls. Returning `$.model` accepts a request without a change. Chain `.set`, `.evolve`, `.emit` and `.run` as needed.

At external boundaries, validate unknown messages with `yield* scene.decodeMessage(value)`. A valid payload still needs authorization and a gameplay decision.

A player asks to light the next beacon. The scene determines the index and elapsed time. The deadline can end a run through the same event as the last light.

```ts
// src/run/Run.messages.ts
import { Schema } from "effect"
import { Message, Event } from "arcadekit"
import { CourseId } from "./Course.ts"

export class BeaconLit extends Event.make("BeaconLit", { index: Schema.Int }) {}
export class RunEnded extends Event.make("RunEnded", {
  course: CourseId, ticks: Schema.Int, cleared: Schema.Boolean
}) {}
export class OutOfReach extends Event.make("OutOfReach", { targetX: Schema.Finite }) {}
export class RunClosed extends Event.make("RunClosed") {}

export class LightBeacon extends Message.player("LightBeacon") {}
export class CloseCourse extends Message.make("CloseCourse") {}
```

The [crew protocol](./multiplayer.md) derives its player requests directly from `LightBeacon`. `CloseCourse` is an internal timer message. Keep it out of the player protocol.

Read [Decisions and facts](https://arcadekit.dev/guides/messages/).

## Follow a tick in order

`scene.step(previous, { input, messages })` advances one tick. Keep each returned `frame.state` for the next call.

1. The scene samples the controls. Omitted axes are zero and omitted buttons are false. `ctx.tick` is the tick being simulated and `ctx.dt` is its duration in seconds.
2. Due timers run in key order, followed by external messages in submission order. Each result is applied immediately. The next message sees its model. A blocked attempt can emit a fact and leave the model unchanged.
3. The optional `program.step(ctx)` handles continuous changes. In an ECS world this hook runs after the gameplay systems. See [world phases](./worlds.md) for ordering with other systems.
4. The scene validates the final model and named `invariants` before publishing. Each invariant reads the model and world and returns a boolean. A failed check leaves the previous snapshot intact.

In `step`, return the existing model, a replacement or the result of `ctx.evolve(patch)`. A patch maps fields to values or updater functions. Treat nested data as immutable. Use `.emit(event)` for a declared fact. Model changes are explicit.

Use `frame.events` for ordered facts, `frame.receipts` for external messages and `frame.scheduled` for timer keys and their receipts. A receipt confirms processing. Use events or state for the outcome.

On the last light, emit `BeaconLit` before `RunEnded`. A second request in that tick sees the finished run. On the deadline, the scheduled fog message sets `finishedAt` before the lamp update runs. That update can rely on the model without checking the deadline again.

```ts
// src/run/Run.ts, continuing the scene above
export const Run = race.make({
  init(ctx) {
    ctx.after("fog", fogTick, new CloseCourse())
    return { x: 40, lit: 0, finishedAt: null }
  },
  update: {
    LightBeacon($) {
      const { props: { course }, model, tick } = $
      const target = lampTarget(course, model)
      if (!target) return $.emit(new RunClosed())
      if (!target.inReach) return $.emit(new OutOfReach({ targetX: target.x }))
      const index = model.lit
      const lit = $.evolve({ lit: index + 1 }).emit(new BeaconLit({ index }))
      if (index + 1 !== beacons[course].length) return lit
      $.cancel("fog")
      return lit.evolve({ finishedAt: tick }).emit(new RunEnded({ course, ticks: tick, cleared: true }))
    },
    CloseCourse($) {
      if ($.tick !== fogTick || $.model.finishedAt !== null) return $.model
      return $.evolve({ finishedAt: $.tick }).emit(
        new RunEnded({ course: $.props.course, ticks: $.tick, cleared: false })
      )
    }
  },
  step(ctx) {
    if (ctx.model.finishedAt !== null) return ctx.model
    return ctx.evolve({ x: x => Math.max(40, Math.min(280, x + ctx.input.move * 120 * ctx.dt)) })
  },
  invariants: { OnCourse: m => m.x >= 40 && m.x <= 280 }
})
```

See [Test gameplay](./testing.md).

## Schedule work and draw randomness

The context in `init`, `step` and the third argument of each event handler provides the scheduler and random streams.

- Use a tick comparison for a simple cooldown. For a message that must run without input, use `ctx.after(key, ticks, message)` once or `ctx.every(key, ticks, message)` repeatedly. Delays are positive integers.
- Reusing a key replaces the future timer. `ctx.cancel(key)` cancels future occurrences. The current tick's due batch is already fixed, so a recurring message can cancel its next occurrence.
- Use `ctx.random()` or `ctx.random.for(key)()` for an independent stream. Keep draw functions local to the callback. The state carries stream cursors forward. Give cosmetic effects separate randomness so changing particle counts leaves gameplay unchanged.

The deadline above uses `after` and is cancelled on an early finish. In the [harbor](./worlds.md), a separate `"ferries"` stream controls traffic. Adding a ferry there cannot change the outcome of a run.

Read [Schedule messages and split random streams](https://arcadekit.dev/guides/time/).
