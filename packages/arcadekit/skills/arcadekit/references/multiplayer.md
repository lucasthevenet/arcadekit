# Local and network play

## Several players on one device

Define one layout on the scene. Pass `{ players: 2 }` to the host or session and read each slot from `$.players`. Use paired profiles for local devices.

```ts
import { Input } from "arcadekit"

export const crew = Input.layout({ ready: Input.button() })
export const profiles = [
  Input.profile(crew, { name: "Pilot", bindings: { ready: Input.key("Enter") } }),
  Input.pair(Input.profile(crew, { name: "Keeper", bindings: { ready: Input.pad("South") } }), {
    seat: 1, gamepad: 0
  })
]
```

Use `TestDevices.make(crew, profiles, { players: 2 })` to check simultaneous input. Read both frames with `rig.frames()`.

## Simulate the same game on clients and the authority

Use `Multiplayer.rollback` from `arcadekit/multiplayer` with a root scene and its children and `maxPlayers`. The scene declares one player’s input layout. Bind an ordered roster per match. The same simulation also runs locally.

1. Declare `LightBeacon` once with `Message.player` and list it in the scene's messages. Keep `CloseCourse` on `Message.make`. Use the runtime's `player.slot` for seat permissions in the decision. The wire codec and ticket types follow the player declarations.
2. Bind manual peers with `Multiplayer.bind(Online, players)`. Open the authority with a unique `match` ID. For each newly authenticated connection, obtain `yield* host.snapshot(player)`. A fresh generation prevents stale input and confirmations crossing reconnects. Use `yield* host.snapshot()` for a spectator.
3. Call `yield* client.step(input)` and deliver the packet through `host.receive(player, packet)`. The server supplies the authenticated sender. Use `client.player.send(message, { within })` for a one-shot request. Keep `predict` pure during prediction and rewind.
4. Call `yield* host.step()`, then `yield* host.confirm()`. Deliver the confirmed frame to all peers with `client.receive(packet)`. Only the host runs authority policies. Wait for `ticket.awaitConfirmed` to confirm processing. An expired request fails with `Multiplayer.Expired`. Ending the session closes pending tickets with `Session.Closed`.

The online mode shares [the run rules](./building-blocks.md) with the solo campaign. The pilot occupies slot zero and the keeper occupies slot one.

```ts
// src/crew/Online.ts
import { Multiplayer } from "arcadekit/multiplayer"
import { Run } from "../run/Run.ts"

export const Online = Multiplayer.define(Run, {
  maxPlayers: 2,
  build: "beacon-run-1"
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
import { LightBeacon } from "../src/run/Run.messages.ts"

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
    expect((yield* lamp.awaitConfirmed).message._tag).toBe("LightBeacon")
  }))
```

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Member identity and controls

Store a `Player.Id` in the model, for example `driver: Schema.NullOr(Player.Id)`. Use `$.player.member` for the authenticated sender of a `Message.player` request. Read `$.inputOf($.model.driver)` in updates and steps. An unassigned, missing or disconnected driver gets neutral controls. ECS systems see only their declared controls.

Use `roster.members` in `init` to create initial game state. Handle `Player.RosterChanged` to decide which data to keep, reset or remove. A reservation keeps its ID across reconnects. A new admission gets a fresh ID even when it reuses a seat. On the scene kernel there is no such notification: key a `Scene.simulation` by `Player.Id` and the roster mounts and unmounts one node per member, as the [relay example](https://github.com/lucasthevenet/arcadekit/blob/main/examples/players/arena.ts) does.

## Choose a transport and what to share

- **Dedicated authority.** `ServerHost.start` from `arcadekit/server` drives its own fixed clock. Use `ServerHost.open` with `yield* server.advance` for manual control. Reserve a slot with `yield* server.claim()` and serve each authenticated connection with `member.serve(link)`. On the other end, `ClientHost.join` from `arcadekit/client` owns the connection and predicts at a measured lead.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket and in-memory links. Bound queues and packet sizes. Use `SessionAuth` from `arcadekit/rooms` for verification. Keep matchmaking, invitations and reconnect policy in the application, as in the rooms example.
- **Private state.** A client running the full simulation receives state needed to reproduce it. For hidden objectives or per-player visibility, use `Replica.define(...).make({ shared, owner })` and optional entity filters from `arcadekit/replication` to send filtered views of confirmed state instead. Test the payload each audience can actually read.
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
