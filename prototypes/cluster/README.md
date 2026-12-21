# Arcadekit in the shape of Effect Cluster

A design study. Nothing here ships in a package.

Today `Scene.define({ model, messages, events, children }).logic({ init, update, step })` follows Effect UI's `Html.component(...).make(...)`. This folder ports two games to the shape of `Entity.make(type, protocol).toLayer(build)` and uses `effect/rpc` for the protocol.

Start with [relay.ts](games/relay.ts), a port of [the 64-player relay](../../examples/players/arena.ts). [race.ts](games/race.ts) and [wind-relay.ts](games/wind-relay.ts) port [the Wind Relay scene tree](../../examples/relay/relay.ts).

## How the pieces map

| Today, after Effect UI | Here, after Effect Cluster |
| --- | --- |
| `Scene.define({ name, model, messages, events })` | `Scene.make(name, [Rpc, ...])`, like `Entity.make`. State is absent from the definition. |
| `Message.player("Sprint")` | `Rpc.make("Sprint", { success, error }).middleware(Player.Authenticated)` |
| `.logic({ init, update, step })` | `Relay.toLayer(Effect.gen(...))` returning `Relay.of({ Sprint, ... })` |
| `model` with `$.evolve(...)` | `State.make(name, { schema, initial })`, which returns an Effect `Ref` |
| `$.emit(new Lap(...))` | A streaming request, `Rpc.make("Laps", { success: Lap, stream: true })` |
| A refusal event such as `CoolingDown` | The request's error channel |
| `props` | A service such as `Course`, or a first request such as `Begin` |
| `children` with `Scene.child(Race, { key, onEmit })` | `race(runId).Begin({ parent })`, with a call back to the parent |
| `status: "paused"` | A `SetPaused` request that the child implements |
| `$.random()`, `$.tick * $.dt` | Effect's `Random` and `Clock`, replaced by the simulation |
| `session.send(message)`, then `ticket.awaitConfirmed` | `yield* relay("heat-1").Sprint()` |
| `Session.open` | `Simulation.layer`, in the role of `Sharding` |

`step`, the roster and controls have no counterpart in Cluster. They are `Scene.onTick`, `Scene.onRoster` and `Player.controls` here.

## What the tests show

[cluster-prototype.test.ts](../../test/cluster-prototype.test.ts) runs both engines side by side.

- The relay matches today's model and lap events for 400 ticks with sprints, a disconnect and a replacement.
- Wind Relay shows the same screen on every tick through a pause, a result and a return to the lobby.
- Rewinding a prediction and replaying recorded frames gives the same checkpoint. Feeds publish each confirmed tick once.
- A plain `Ref` compiles, but rollback misses it and the scene desynchronizes. `Effect.sleep` in a handler also compiles and fails the tick at runtime. Today's `init`, `update` and `step` return a plain model, so an Effect or a promise is a type error.

Run `node prototypes/cluster/bench.ts` after `pnpm run build:core` to time one simulation step of the relay on each engine. The prototype leaves out receipts, tracing and replay evidence, which today's engine includes.

## Not covered

Rendering, networking, prediction lead, ECS worlds, policies, prepared data and keyed timers. Feeds and `GetStandings` are the only ways to observe a scene, so a renderer would need either a view request or access to private state.
