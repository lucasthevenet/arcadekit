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

For prediction and rollback, `Multiplayer.define` from `arcadekit/multiplayer` takes one `Game.fromScene` game and a fixed player roster. Keep menus, changing rosters and loading outside that match. Share the same versions of the scene, input protocol and simulation data.

1. Define `players`, the per-player `input` layout, a `build` ID and a `batch` function. Turn per-player samples into the scene's inputs and actions in the supplied player order. For one-shot requests declare a `command` schema.
2. Open `yield* Multiplayer.host(definition, props, options)` in an Effect scope. Give each live run a unique `match` ID. Bootstrap each `yield* Multiplayer.client(definition, player, snapshot)` from `yield* host.snapshot`.
3. A client calls `yield* client.step(submission)`, renders the prediction and sends the result's `packet`. Pass it to `yield* host.receive(player, packet)` using identity from the authenticated connection.
4. Drive predictions with `yield* host.step()`. Keep `batch` and `predict` pure. Missing input holds the previous sample by default. Commands never repeat automatically. Late changes can replace unconfirmed ticks.
5. Finalize each tick with `yield* host.confirm()`. Send the returned packet to every client, including the sender. Apply it with `yield* client.receive(packet)` and read the corrected state. Use `session.frames` for final receipts. Only the host runs authority policies on confirmation.

The online mode shares [the run rules](./building-blocks.md) with the solo campaign. The server assigns roles. Only the pilot's steering and the keeper's lamp commands reach the scene. Players cannot send `CloseCourse` or claim that a beacon was lit.

```ts
// src/crew/Online.ts
import { Schema } from "effect"
import { Game } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Run } from "../run/Run.ts"
import { LightBeacon } from "../run/Run.actions.ts"

export const Online = Multiplayer.define(Game.fromScene(Run), {
  players: ["pilot", "keeper"],
  input: Run.spec.input,
  command: Schema.Literal("light"),
  build: "beacon-run-1",
  batch: ({ players }) => ({
    input: { move: players.pilot.input.move },
    actions: players.keeper.commands.map(() => new LightBeacon())
  })
})
```

This match shares the scene, while the [campaign's local record policy](./runtime.md) stays in the solo game. For online awards, attach a policy to the authority's game and identify recipients from the authenticated roster. A predicted clear can still be rolled back.

Use one driver per session. In a browser client, sample the local role's controls with `BrowserInput.open` from `arcadekit/browser` and pass them to `client.step`. Starting `BrowserHost.run` would open a separate local game. Stop prediction at `WindowExceeded` and let confirmations catch up. On divergence, compare build, seed, content and tick inputs. Recover from a trusted host snapshot.

To exercise rollback, let the authority predict no movement on tick one. Deliver the pilot's input before confirmation. The keeper should now see the boat at 42 instead of 40.

```ts
// test/Crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Online } from "../src/crew/Online.ts"

it.effect("the keeper sees the pilot's late steering in the confirmed tick", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Online, { course: "cove" }, { match: "late-pilot" })
    const snapshot = yield* host.snapshot
    const pilot = yield* Multiplayer.client(Online, "pilot", snapshot)
    const keeper = yield* Multiplayer.client(Online, "keeper", snapshot)

    const late = yield* pilot.step({ input: { move: 1 } })
    const idle = yield* keeper.step()
    yield* host.receive("keeper", idle.packet)
    const predicted = yield* host.step()
    expect(predicted.frame.state.model.x).toBe(40)

    yield* host.receive("pilot", late.packet)
    const packet = yield* host.confirm()
    yield* pilot.receive(packet)
    yield* keeper.receive(packet)
    expect(yield* keeper.read(s => s.confirmed.model.x)).toBe(42)
  }))
```

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose a transport and what to share

- **Dedicated authority.** `ServerHost.start` from `arcadekit/server` drives its own fixed clock. Use `ServerHost.open` with `yield* server.advance` for manual control. Serve one authenticated player per connection with `server.serve(player, link)`.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket and in-memory links. Bound queues and packet sizes. Use `Rooms` and `SessionAuth` from `arcadekit/rooms` for matchmaking, spectators and reconnects.
- **Private state.** A client running the full simulation receives state needed to reproduce it. For hidden objectives or per-player visibility, use `Replica.project` and `Interest` from `arcadekit/replication` to send filtered views of confirmed state instead. Test the payload each audience can actually read.
- **Tests.** Simulate delayed and duplicate input with `TestNetwork` from `arcadekit/testing`. Check that clients converge on confirmed state after correction, rewards are applied once, and reconnecting restores the right player and tick.

For live play the room service owns the match scope. It starts the clock once, then attaches each authenticated crew member to their assigned seat.

```ts
// src/server/matches.ts
import { ServerHost } from "arcadekit/server"
import { Online } from "../crew/Online.ts"
import type { CourseId } from "../run/Course.ts"

export const startMatch = (match: string, course: CourseId) =>
  ServerHost.start(Online, { course }, { match, confirmationDelay: 3 })
```

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
