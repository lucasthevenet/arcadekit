# Local and network play

## Several players on one device

Import `Input` from `arcadekit`. Use `Input.seats(playerIds, layout)` to repeat a control layout for local players. Give `seats.layout` to the scene and use `seats.read(ctx.input, player)` in its rules. Bind each player's devices with `seats.bindings` in the browser.

Use `Input.controller` or the `Devices` rig from `arcadekit/testing` to test two simultaneous inputs. Verify that each seat reads its own controls.

In the harbor, both crew members hold ready to depart. The pilot uses the keyboard and the keeper uses a gamepad. During the run they have different jobs, so bind the pilot's steering to `move` and the keeper's lamp press to `LightBeacon`.

```ts
// src/crew/Local.ts
import { Input } from "arcadekit"

export const crew = Input.seats(["pilot", "keeper"], { ready: Input.button() })
export const readyBindings = crew.bindings({
  pilot: { ready: Input.key("Enter") },
  keeper: { ready: Input.gamepad("South") }
})

export function bothReady(input: Input.State<typeof crew.layout>) {
  return crew.read(input, "pilot").ready && crew.read(input, "keeper").ready
}
```

Read [Local multiplayer](https://arcadekit.dev/guides/input/).

## Simulate the same game on clients and the authority

Use `Multiplayer.define` from `arcadekit/multiplayer` with a single-scene simulation, `maxPlayers` and the input layout for one player. Bind an ordered roster per match. The same simulation also runs locally.

1. Declare `LightBeacon` once with `Action.player` and list it in the scene's actions. Keep `CloseCourse` on `Action.make`. Use the runtime's `player.slot` for seat permissions in the decision. The wire codec and ticket types follow the player declarations.
2. Bind manual peers with `Multiplayer.bind(Online, players)`. Open the authority with a unique `match` ID. For each newly authenticated connection, obtain `yield* host.snapshot(player)`. A fresh generation prevents stale input and confirmations crossing reconnects. Use `yield* host.snapshot()` for a spectator.
3. Call `yield* client.step(input)` and deliver the packet through `host.receive(player, packet)`. The server supplies the authenticated sender. Use `client.player.send(action, { within })` for a one-shot request. Keep `controls` and `predict` pure during prediction and rewind.
4. Call `yield* host.step()`, then `yield* host.confirm()`. Deliver the confirmed frame to all peers with `client.receive(packet)`. Only the host runs authority policies. Wait for `ticket.awaitConfirmed` for acceptance or rejection. An expired request fails with `Multiplayer.Expired`. Ending the session closes pending tickets with `Session.Closed`.

The online mode shares [the run rules](./building-blocks.md) with the solo campaign. The pilot occupies slot zero and the keeper occupies slot one.

```ts
// src/crew/Online.ts
import { Simulation } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Run } from "../run/Run.ts"

export const Online = Multiplayer.define(Simulation.fromScene(Run), {
  maxPlayers: 2,
  input: Run.spec.input,
  build: "beacon-run-1",
  controls: ({ seats }) => ({ move: seats[0]!.move })
})
```

A managed client uses `ClientHost.join(Online, assignment, { input })` from `arcadekit/client`. The assignment holds the match ID, roster, assigned player and a `connect` Effect. Acquire it after the search scope closes. A failed handshake releases the connection. Configure matching `maxPrediction` limits on both sides. The client suspends new prediction at the limit and samples once per predicted tick. Read confirmed state with `client.read` and predicted state with `client.prediction.read(s => s.predicted)`.

To exercise rollback, let the authority predict no movement on tick one. Deliver the pilot's input before confirmation. The keeper should now see the boat at 42 instead of 40. The keeper's lamp command rides the same tick and is refused, because the boat is not yet in reach.

```ts
// test/Crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Online } from "../src/crew/Online.ts"
import { LightBeacon } from "../src/run/Run.actions.ts"

it.effect("the keeper sees the pilot's late steering in the confirmed tick", () =>
  Effect.gen(function*() {
    const match = Multiplayer.bind(Online, ["pilot", "keeper"])
    const host = yield* Multiplayer.host(match, { course: "cove" }, { match: "late-pilot" })
    const pilot = yield* Multiplayer.client(match, "pilot", yield* host.snapshot("pilot"))
    const keeper = yield* Multiplayer.client(match, "keeper", yield* host.snapshot("keeper"))

    const lamp = yield* keeper.player.send(new LightBeacon())
    const late = yield* pilot.step({ move: 1 })
    const idle = yield* keeper.step()
    yield* host.receive("keeper", idle.packet)
    const predicted = yield* host.step()
    expect(predicted.frame.state.model.x).toBe(40)

    yield* host.receive("pilot", late.packet)
    const packet = yield* host.confirm()
    yield* pilot.receive(packet)
    yield* keeper.receive(packet)
    expect(yield* keeper.read(s => s.confirmed.model.x)).toBe(42)
    expect((yield* lamp.awaitConfirmed)._tag).toBe("Rejected")
  }))
```

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose a transport and what to share

- **Dedicated authority.** `ServerHost.start` from `arcadekit/server` drives its own fixed clock. Use `ServerHost.open` with `yield* server.advance` for manual control. Serve one authenticated player per connection with `server.serve(player, link)`. On the other end, `ClientHost.join` from `arcadekit/client` owns the connection and predicts at a measured lead.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket and in-memory links. Bound queues and packet sizes. Use `Rooms` and `SessionAuth` from `arcadekit/rooms` for matchmaking, spectators and reconnects.
- **Private state.** A client running the full simulation receives state needed to reproduce it. For hidden objectives or per-player visibility, use `Replica.project` and `Interest` from `arcadekit/replication` to send filtered views of confirmed state instead. Test the payload each audience can actually read.
- **Tests.** Simulate delayed and duplicate input with `TestNetwork` from `arcadekit/testing`, and change the latency mid-test with `link.shape`. Check that clients converge on confirmed state after correction, each command's ticket settles once, rewards are applied once, and reconnecting restores the right player and tick.

For live play the room service owns the match scope. It starts the clock once, then attaches each authenticated crew member to their assigned seat.

```ts
// src/server/matches.ts
import { ServerHost } from "arcadekit/server"
import { Online } from "../crew/Online.ts"
import type { CourseId } from "../run/Course.ts"

export const startMatch = (match: string, course: CourseId) =>
  ServerHost.start(Online, { course }, { match, players: ["pilot", "keeper"], confirmationDelay: 3 })
```

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
