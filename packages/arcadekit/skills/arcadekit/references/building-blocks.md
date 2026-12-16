# Implement scene rules

Import `Scene`, `Tick`, `Input`, `Action`, `Event` and `Rejection` from `arcadekit` and `Schema` from `effect`. Use the scene's concrete inferred type throughout so TypeScript can check the handlers, bindings and tests against the same contract.

## Declare the scene

`Scene.define(spec).logic(rules)` produces a reusable scene. Define it once and create an independent state for each run.

| Field in `spec` | Purpose |
| --- | --- |
| `name`, `clock` | A stable name and `Tick.fixed(hz)`. Composed scenes share a tick rate. |
| `model` | A synchronous schema for committed state. Use `Schema.Struct` for records, `Schema.Int` for counts, `Schema.Finite` for positions and `Schema.Array` for collections. |
| `props`, `prepared` | Optional schemas for caller-supplied settings and data prepared before initialization |
| `input` | Named continuous controls from `Input.axis()` and `Input.button()` |
| `actions` | The action classes that the scene accepts, including scheduled actions |
| `events` | Additional event classes emitted directly by the simulation. Events declared by actions are already included. |
| `world` | An optional [ECS world plan](./worlds.md) |
| `version` | A compatibility boundary for [checkpoints](./persistence.md) |

In `rules.init(ctx)`, return a fresh model. Use `ctx.props`, `ctx.prepared`, seeded randomness and the writable world as needed. A direct call to `scene.initial(props, options)` starts at tick zero. Pass `{}` for absent props. Options can include `seed` and must include `prepared` when its schema is declared.

Read [A first scene](https://arcadekit.dev/guides/scene/).

## Define messages and handlers

Declare message classes by extending the corresponding factory. Use stable, distinct tags. Supply a record of Effect schema fields for a payload. Register the classes and send instances.

| Declaration | Handler in `rules` |
| --- | --- |
| `Event.make(tag, fields)` | `evolve[tag](model, event, ctx)` returns the next model. Apply the outcome already decided. |
| `Rejection.make(tag, fields)` | A decision returns a refusal to the caller. It has no evolution handler. |
| `Action.make(tag, { input, events, rejects })` | `decide[tag](ctx, action)` reads the current state and returns an array of declared events or one declared rejection. |

Omit unused fields. The action's `input` describes its payload. The scene's `input` describes held controls. A decision returning `[]` accepts a request without emitting a fact. When a request is illegal, return its declared reason so callers can distinguish it from an accepted no-op.

At external boundaries, validate unknown actions with `yield* scene.decodeAction(value)`. A valid payload still needs authorization and a gameplay decision.

Read [Decisions and facts](https://arcadekit.dev/guides/actions/).

## Follow a tick in order

`scene.step(previous, { input, actions })` advances one tick. Keep each returned `frame.state` for the next call.

1. The scene samples the controls. Omitted axes are zero and omitted buttons are false. `ctx.tick` is the tick being simulated and `ctx.dt` is its duration in seconds.
2. Due timers run in key order, followed by external actions in submission order. Each accepted event is applied immediately. The next decision observes the updated model. A refusal produces a receipt and the tick continues.
3. The optional `rules.step(ctx)` handles continuous changes. In an ECS world this hook runs after the gameplay systems. See [world phases](./worlds.md) for ordering with other systems.
4. The scene validates the final model and named `invariants` before publishing. Each invariant reads the model and world and returns a boolean. A failed check leaves the previous snapshot intact.

In `step`, return the existing model, a replacement or the result of `ctx.evolve(patch)`. A patch maps fields to values or updater functions. Treat nested data as immutable. To emit a declared fact, `ctx.record(event)` applies its handler immediately and returns the resulting model. Returning a stale model after recording can overwrite that change.

Use `frame.events` for ordered facts, `frame.receipts` for external actions and `frame.scheduled` for timer keys and their receipts. Narrow a receipt by `_tag` to read `events` on `Accepted` or `reason` on `Rejected`.

See [Test gameplay](./testing.md).

## Schedule work and draw randomness

The context in `init`, `step` and the third argument of each event handler provides the scheduler and random streams.

- Use a tick comparison for a simple cooldown. For an action that must run without input, use `ctx.after(key, ticks, action)` once or `ctx.every(key, ticks, action)` repeatedly. Delays are positive integers.
- Reusing a key replaces the future timer. `ctx.cancel(key)` cancels future occurrences. The current tick's due batch is already fixed, so a recurring action can cancel its next occurrence.
- Use `ctx.random()` or `ctx.random.for(key)()` for an independent stream. Keep draw functions local to the callback. The state carries stream cursors forward. Give cosmetic effects separate randomness so changing particle counts leaves gameplay unchanged.

Read [Schedule actions and split random streams](https://arcadekit.dev/guides/time/).
