# Local and network play

## Several players on one device

A session has one member per seat. Pass `seats: 2` to `Session.local` and to `Browser.run`. Give an action other keys for a second player on the same keyboard. Pair gamepads with seats through `pads: { 0: 0, 1: 1 }` on `Browser.run`. An unpaired seat reads every gamepad.

```ts
import { Input } from "arcadekit"

export const Boat = Input.actions("Boat", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], {
    seats: { 1: [Input.keys("KeyA", "KeyD")] }
  })
})
```

Decide who a scene listens to.

- **One scene per player.** Declare `key: Player.Id` on the contract and select one child per member with `players.map(key => Scene.child(CarLogic, { key }))`. `on` and `$.input` hear only that member.
- **One scene for everybody.** A scene without a player key hears every member. The strongest axis wins. A button counts once per tick, for the first member who pressed it, and every choice counts. `$.player` is the member who acted. When one `step` needs the controls of each member, as in a fighting game, read `$.seats`. It has one `{ slot, player, input }` per member in slot order, with neutral values for a member who sends nothing.

## Share the run between two machines

An online game is the same simulation behind another session. The solo campaign opens `RunLogic` with `Session.local`. The crew opens it with `Session.online`. [The rules](./building-blocks.md) do not change.

```ts
// src/crew/Online.ts
import { Session } from "arcadekit"
import type { CourseId } from "../run/Course.ts"
import { RunLogic } from "../run/Run.ts"

/** What both ends must agree on. Change the signature when the rules or the courses change. */
export const wire = { signature: "beacon-run/1", maxPrediction: 12, dt: 1 / 60 }

/** The same run as the solo campaign, for a crew of two. */
export const online = (room: string, course: CourseId) =>
  Session.online(RunLogic, { room, seats: 2, props: { course } })
```

One machine is the authority. It confirms each tick when the frames of all members are in, or after `confirmationDelay` ticks without them. Every other machine predicts ahead and rolls back when a confirmed tick differs.

1. Select the `Session.online` child from a local scene, as the campaign selects its local run. Deselecting it leaves the room. Naming another `room` leaves the old one and joins the new one, with or without a `key`.
2. Provide `Session.Transport` to the page. Its `join(room, { seats, scene, props })` returns the `connection` and the `member` the server assigned, with `null` for a spectator. Return `signature` and `maxPrediction` of `wire` beside them. A page whose values differ from the host's is refused, and `reason` on its link names the difference.
3. Read `h.links.<name>.status` in the view. It is `connecting`, `live`, `lost` or `desynced`. The simulation is not mounted until it is `live`. Nothing reconnects by itself. Select the child again, or give it another `key`, to join afresh.
4. Pass `frozen` to `Session.online` to ask for a pause that stops every machine at the same tick. The host must allow it with `pause: { seconds: 30 }`, which is what each member may use over the whole match. While the match is paused, `h.links.<name>.paused` is `{ by, left }` on every machine and `status` stays `live`. A request that is not allowed has no effect, so show the player that the match goes on.
5. Handle a one-shot request in `on`, as a button or an `Input.choice`. One that reaches the authority late happens in the next open tick, once. There is no receipt, so read the outcome from the model or from what the session emits.
6. Show a score, a winner or a result from the **confirmed** state, which no correction takes back. That is what `get` and `all` read in a local scene. A view inside the match draws the **prediction** and finds the confirmed state in `h.confirmed`. In a local scene, read `$.predicted.get(Run)` or `h.predicted.get(Run)` for what follows the picture, such as a camera. Start no sound, save or scene from it. In a renderer view of that local scene, move with `h.predicted.lerp(Run, r => r.x)`. It glides once to a corrected place and stands still when the match skips a tick.

The room service owns the scope of a match and starts its clock.

```ts
// src/server/matches.ts
import { Effect } from "effect"
import { SessionHost } from "arcadekit/server"
import { online, wire } from "../crew/Online.ts"
import type { CourseId } from "../run/Course.ts"

/** Open one match in the scope of its room and start its clock. */
export const startMatch = (match: string, course: CourseId) =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(online(match, course), { ...wire, match })
    yield* Effect.forkScoped(SessionHost.pace(host))
    return host
  })
```

A server that opens a match for its first player learns the course from `props` in `join`. Send `scene` and `props` over the new connection before the match starts. They are the name of the scene and its props as JSON, encoded with the schema of the scene. They come from a client, so the server must decode them with a schema of what it allows before it calls `startMatch`. Once the match runs, the host's own props win on every machine.

Authenticate a connection first. Then take a seat with `yield* host.admit()` and attach the link with `yield* seat.serve(connection)`. The seat lives as long as the scope that admitted it, so a player reconnects by serving a new connection on the same seat. `host.serve(null, connection)` attaches a spectator. Give `SessionHost.host` the `policies` of the match. They run on the authority alone.

Test a match without a socket. `TestNetwork` delays, loses, repeats and reorders packets on a clock the test owns.

```ts
// test/Crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { online, wire } from "../src/crew/Online.ts"
import { Boat } from "../src/run/controls.ts"
import { Run, RunLogic } from "../src/run/Run.ts"

const steer: Input.Frame = { actions: { [Boat.Steer.id]: 1 }, groups: [], messages: [] }
const lamp: Input.Frame = {
  actions: { [Boat.Lamp.id]: { held: false, pressed: true } }, groups: [], messages: []
}

it.effect("both crew members end on the same run although the pilot's link is slow", () =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(online("cove-1", "cove"), { ...wire, match: "cove-1" })
    const board = Effect.fn(function*(latency: number) {
      const seat = yield* host.admit()
      const link = yield* TestNetwork.pair({ latency })
      yield* seat.serve(link.server)
      link.advance(latency)
      const client = yield* SessionHost.join(RunLogic, link.client, { ...wire, match: "cove-1", player: seat.player })
      return { client, link }
    })
    const pilot = yield* board(3)
    const keeper = yield* board(0)
    const crew = [pilot, keeper]

    for (let tick = 0; tick < 240; tick++) {
      yield* pilot.client.advance(tick < 150 ? steer : Input.neutral)
      yield* keeper.client.advance(tick === 200 ? lamp : Input.neutral)
      for (const { link } of crew) link.advance()
      yield* Effect.yieldNow
      yield* host.advance()
      for (const { link } of crew) link.advance()
      yield* Effect.yieldNow
    }

    // The slow pilot steered a boat the host had already moved, so the host corrected itself.
    expect(host.session.progress().rollbacks).toBeGreaterThan(0)
    expect(Session.at(host.session.confirmed).model(Run)).toMatchObject({ x: 280, lit: 1 })
    expect(keeper.client.session.model(Run)).toMatchObject({ x: 280, lit: 1 })
    expect(pilot.client.session.model(Run)).toMatchObject({ x: 280, lit: 1 })
  }))
```

Commits from the server need an ordered, reliable link. Frames to the server may be repeated or out of order. Check that every client ends on the authority's commit, that an award is given once, and that a reconnect finds the same member.

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose what to share

- **Private state.** Every machine of a rollback session holds the whole state. For hidden hands or private objectives declare a view with `Replica.define` from `arcadekit/replication`, list the choices a member may make in its `input`, project it with `.project(logic, { shared, owner })` and pass it to `SessionHost.host` as `replication`. The client shows it with `Session.replica(definition.scene, { room })`. Test the packets each member receives.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket, WebRTC, worker and in-memory links with bounded queues. Use `SessionAuth` from `arcadekit/rooms` to verify a caller. Keep matchmaking, invitations and reconnect policy in the application, as the rooms example does.
- **No server.** One player's page can host. It opens the match in `join` of its `Session.Transport`, serves itself over `Transport.pair` and the other page over `Transport.invite(exchange)`. The other page calls `Transport.accept(invite, reply)`. The game carries the two strings and names a STUN server in `iceServers`. The hosting player can cheat, and the match ends when they leave, so use a server for rankings.
- **Slow links.** A client predicts `maxPrediction` ticks ahead at most, 12 by default. When a round trip takes longer, its input arrives late. Raise the value in `wire`, so that the host and the page's `join` both have it.
- **Rollback depth.** `session.progress().corrected` is the latest correction as `{ tick, depth }`: the first tick that ran again, and how many did. It is `undefined` until there is one. Read it to see how rough the match is for a player. `rollbacks` and `mispredicted` are totals since the start.
- **Versions.** `signature` names the rules and the content. Peers that disagree on it, on `dt` or on `maxPrediction` are refused before the first tick.

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
