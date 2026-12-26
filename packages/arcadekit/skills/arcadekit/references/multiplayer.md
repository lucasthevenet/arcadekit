# Local and network play

## Several players on one device

Pass `seats: 2` to `Browser.run`. Every seat of the page plays in a match, or those that `playing` of `Session.add` names. `playing` is an Effect of a list of seats, read before every tick, so a second player can join later. `[]` watches. This is the same at home and in a room. Give an action other keys for a second player on the same keyboard. Pair gamepads with seats through `pads: { 0: 0, 1: 1 }` on `Browser.run`. An unpaired seat reads every gamepad.

```ts
import { Input } from "arcadekit"

export const Helm = Input.actions("Helm", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], {
    seats: { 1: [Input.keys("KeyA", "KeyD")] }
  })
})
```

Decide who a node listens to.

- **One node per player.** `yield* Player.each("Cars", Car)` keeps a car for each player, from when they join until they leave. The car and every node below it are the branch of that player. There `Input.read(Drive)`, `Input.pressed(Drive.Fire)` and `Input.capture([Drive])` mean their controls, and `yield* Player.Me` gives `{ id, slot }`. Pass no player id from node to node. For a lane, a side or a colour, use the `slot`. It stays when somebody else leaves. `yield* Player.here` is `false` while nobody is at the controls of the player. A branch that frees itself stays away until `cars.renew(id)`.
- **One node per player, when you say so.** `yield* Player.group("Menus", Menu)`, then `menus.spawn(id)`.
- **One node for everybody.** `Player.anyone.pressed(Helm.Lamp)` hears every member and brings `{ by, data }`. `Player.anyone.read(Helm)` gives the strongest of each control, as the [boat](./nodes.md) uses it. To compare players, read `Player.of(id)` for each of `yield* Player.all`.
- **A game for one player.** With `players: 1` in `Node.simulation`, `Input` works in every node of it.

## Let bots play

`Input.drive(Drive, think)` in the branch of a player works the controls of that player. `think` runs at the start of each tick. Its answer takes the place of the whole group, and what it leaves out is let go. Give `undefined` to leave the controls to the devices.

```ts
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Helm } from "../run/controls.ts"

/** Steers while nobody is at the helm. */
export class Autopilot extends Node.Service<Autopilot>()("Autopilot", {
  make: Input.drive(Helm, Effect.gen(function*() {
    if (yield* Player.here) return undefined
    return { Steer: 1, Lamp: (yield* Node.tick) % 60 === 0 }
  }))
}) {}
```

- On one machine, `at: Session.here({ fill: 4 })` keeps four players in the match. `Player.here` is `false` for those without a seat.
- In a room, the `seats` of the host's `Session.online` are players from the first tick on, with `here` false until somebody takes the place. The bot plays again while a link is down.
- Do not give a bot a connection or a clock of its own. Every machine runs it with the game, and a replay plays it again.
- `true` for a button means that the bot holds it down. It has to let go before it can press again.

## Share the run between two machines

An online game is the same game in another place. The solo campaign adds `RunGame` without `at`, which is this machine. The crew adds it with `at: Session.room(room)`. The host opens it with `Session.online`. [The nodes](./nodes.md) do not change.

```ts
// src/crew/online.ts
import { Session } from "arcadekit"
import type { CourseId } from "../run/course.ts"
import { RunGame } from "../run/run.ts"

/** What both ends must agree on. Change the signature when the courses change, and `version` of the game with the rules. */
export const wire = { signature: "beacon-run/1", maxPrediction: 12, dt: 1 / 60 }

/** The same run as the solo campaign, for a crew of two. This is for the host. */
export const online = (room: string, course: CourseId) =>
  Session.online(RunGame, { room, seats: 2, props: { course } })
```

One machine is the authority. It confirms each tick when the frames of all members are in, or after `confirmationDelay` ticks without them. Every other machine predicts ahead and rolls back when a confirmed tick differs.

1. Hold it with `Session.add("Run", RunGame, { at: Session.room(room), props: { course } })` in a node of the page, as the voyage holds its run. Freeing the node leaves the room. Join another room by freeing the node and spawning a new one.
2. Provide `Session.Transport` to the page. Its `join(room, { playing, pass, game, props })` returns the `connection` and the `member` the server assigned, with `null` for a spectator. Leave out `member` when the host uses `host.link`. `pass` is what the page gave to `Session.room(room, { pass })`, such as a token. Return `signature` and `maxPrediction` of `wire` beside them. A page whose values differ from the host's is refused, and `detail` on its link names the difference.
3. Read `match.link` in the view. Its `status` is `connecting`, `live`, `refused`, `lost` or `desynced`. `refused` has a `reason` to act on: `full`, `denied`, `closed`, `version`, `game` or `checkpoint`. Fail in `join` with `new Session.Refused({ reason: "full" })` to say so. There is no game to read until it is `live`. Nothing reconnects by itself. Spawn the node again to join afresh.
4. Pass `frozen` to `Session.add` to ask for a pause that stops every machine at the same tick. The host must allow it with `pause: { seconds: 30 }`, which is what each member may use over the whole match. While the match is paused, `paused` of the link is `{ by, left }` on every machine and `status` stays `live`. A request that is not allowed has no effect, so show the player that the match goes on.
5. A press or a choice that reaches the authority late happens in the next open tick, once. There is no receipt, so read the outcome from the game or from what it announces.
6. Show a score, a winner or a result from the **confirmed** state, which no correction takes back. That is what `match.read` and `match.heard` give the page. What follows the match draws the **prediction** and finds the confirmed state with `Node.confirmed(run.lit)`. On the page, `match.predicted(...)` reads what follows the picture, such as a camera. Start no sound, save or screen from it.

The room service owns the scope of a match and starts its clock.

```ts
// src/server/matches.ts
import { Effect } from "effect"
import { SessionHost } from "arcadekit/server"
import { online, wire } from "../crew/online.ts"
import type { CourseId } from "../run/course.ts"

/** Open one match in the scope of its room and start its clock. */
export const startMatch = (match: string, course: CourseId) =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(online(match, course), { ...wire, match })
    yield* Effect.forkScoped(SessionHost.pace(host))
    return host
  })
```

A server that opens a match for its first player learns the course from `props` in `join`. Send `game` and `props` over the new connection before the match starts. They are the name of the game and its props as JSON. They come from a client, so the server must decode them with a schema of what it allows before it calls `startMatch`. Once the match runs, the host's own props win on every machine.

Authenticate a connection first. Then take a seat with `yield* host.admit()` and attach the link with `yield* seat.serve(connection)`. The seat lives as long as the scope that admitted it, so a player reconnects by serving a new connection on the same seat. For several people at one machine use `yield* host.link(connection, { players: 2 })` instead. The host then gives each seat that plays there a player, and takes them back when the link closes. `match.mine` has them. `host.serve(null, connection)` attaches a spectator. Give `SessionHost.host` the `policies` of the match. They run on the authority alone.

Test a match without a socket. `TestNetwork` delays, loses, repeats and reorders packets on a clock the test owns.

```ts
// test/crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { online, wire } from "../src/crew/online.ts"
import { Helm } from "../src/run/controls.ts"
import { RunGame } from "../src/run/run.ts"

const steer: Input.Frame = { actions: { [Helm.Steer.id]: 1 }, groups: [] }
const lamp: Input.Frame = {
  actions: { [Helm.Lamp.id]: { held: false, pressed: true } }, groups: []
}

it.effect("both crew members end on the same run although the pilot's link is slow", () =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(online("cove-1", "cove"), { ...wire, match: "cove-1" })
    const board = Effect.fn(function*(latency: number) {
      const seat = yield* host.admit()
      const link = yield* TestNetwork.pair({ latency })
      yield* seat.serve(link.server)
      link.advance(latency)
      const client = yield* SessionHost.join(RunGame, link.client, { ...wire, match: "cove-1", player: seat.player })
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
    for (const { read } of [host.session, pilot.client.session, keeper.client.session]) {
      expect(read(({ boat, lit }) => Effect.all({ boat, lit }))).toEqual({ boat: 280, lit: 1 })
    }
  }))
```

Commits from the server need an ordered, reliable link. Frames to the server may be repeated or out of order. Check that every client ends on the authority's commit, that an award is given once, and that a reconnect finds the same member.

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose what to share

- **Private state.** Every machine of a rollback session holds the whole state. For hidden hands or private objectives declare a view with `Replica.define` from `arcadekit/replication`, list the choices a member may make in its `input`, project it with `.project(Game, { shared, owner })` and pass it to `SessionHost.host` as `replication`. The client holds it with `Session.watch("Table", definition, { at: Session.room(room) })` and reads `view` in the branch of a seat, or `views`. Given the projection instead of the definition, `Session.watch` also runs at home on the same screen. Test the packets each member receives.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket, WebRTC, worker and in-memory links with bounded queues. Use `SessionAuth` from `arcadekit/rooms` to verify a caller. Keep matchmaking, invitations and reconnect policy in the application.
- **No server.** One player's page can host. It opens the match in `join` of its `Session.Transport`, serves itself over `Transport.pair` and the other page over `Transport.invite(exchange)`. The other page calls `Transport.accept(invite, reply)`. The game carries the two strings and names a STUN server in `iceServers`. The hosting player can cheat, and the match ends when they leave, so use a server for rankings.
- **Slow links.** A client predicts `maxPrediction` ticks ahead at most, 12 by default. When a round trip takes longer, its input arrives late. Raise the value in `wire`, so that the host and the page's `join` both have it.
- **Rollback depth.** `session.progress().corrected` is the latest correction as `{ tick, depth }`: the first tick that ran again, and how many did. It is `undefined` until there is one. `rollbacks` and `mispredicted` are totals since the start.
- **Versions.** `version` of `Node.simulation` names the rules, and `signature` a build. Peers that disagree on either, on the tick rate or on `maxPrediction` are refused before the first tick.

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
