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
- In a room, `fill: 4` of `Room.open` does the same. The next person takes over the first player that nobody plays. The bot plays again while a link is down.
- Do not give a bot a connection or a clock of its own. Every machine runs it with the game, and a replay plays it again.
- `true` for a button means that the bot holds it down. It has to let go before it can press again.

## Share the run between two machines

An online game is the same game in another place. The solo campaign adds `RunGame` without `at`, which is this machine. The crew adds it with `at: Session.room(name)`, and the server opens the room. [The nodes](./nodes.md) do not change.

```ts
// src/server/matches.ts
import { Effect } from "effect"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import type { CourseId } from "../run/course.ts"
import { RunGame } from "../run/run.ts"

/** Open one match in the scope of its lobby and start its clock. */
export const startMatch = Effect.fn(function*(name: string, course: CourseId) {
  const room = yield* Room.open(RunGame, { name, props: { course }, grace: 30 })
  yield* Effect.forkScoped(Room.pace(room))
  return room
})

/** Run this for each link, in a scope of its own. It returns when the link ends. */
export const enter = Effect.fn(function*(
  room: Room.Room, link: Transport.Connection, accountOf: (pass: unknown) => string | undefined
) {
  const caller = yield* Effect.timeout(Room.greet(link), "10 seconds")
  const account = accountOf(caller.pass)
  if (account === undefined) return yield* caller.refuse("denied")
  yield* room.admit(caller, { key: account, players: 1 })
})
```

One machine is the authority. It confirms each tick when the frames of all players are in, or after `confirmationDelay` ticks without them. Every other machine predicts ahead and rolls back when a confirmed tick differs.

1. Hold it with `Session.add("Run", RunGame, { at: Session.room(room), props: { course } })` in a node of the page, as the voyage holds its run. Freeing the node leaves the room. Join another room by freeing the node and spawning a new one.
2. Provide the way to the server: `Layer.succeed(Session.Transport, { connect: room => Transport.connect("wss://example.com/" + room) })`. `connect` gives the link and nothing else. The library writes the first messages, so do not add a handshake. `Session.room(name, { pass })` carries what tells the server who this is, such as a token.
3. Read `match.link` in the view. Its `status` is `connecting`, `live`, `refused`, `lost` or `desynced`. `refused` has a `reason` to act on: `full`, `denied`, `closed`, `version`, `game` or `checkpoint`. There is no game to read until it is `live`. Nothing reconnects by itself. Spawn the node again to join afresh.
4. Pass `frozen` to `Session.add` to ask for a pause that stops every machine at the same tick. The room must allow it with `pause: { seconds: 30 }`, which is what each player may use over the whole match. While the match is paused, `paused` of the link is `{ by, left }` on every machine and `status` stays `live`. A request that is not allowed has no effect, so show the player that the match goes on.
5. A press or a choice that reaches the authority late happens in the next open tick, once. There is no receipt, so read the outcome from the game or from what it announces.
6. Show a score, a winner or a result from the **confirmed** state, which no correction takes back. That is what `match.read` and `match.heard` give the page. What follows the match draws the **prediction** and finds the confirmed state with `Node.confirmed(run.lit)`. On the page, `match.predicted(...)` reads what follows the picture, such as a camera. Start no sound, save or screen from it.

On the server:

- **Who somebody is.** `caller.pass`, `caller.props`, `caller.room` and `caller.game` come from a client. Decode them with a schema of what you allow. Give `room.admit` a `key` that only the server knows, such as an account.
- **Who comes back.** With `grace: 30` the players of a key stay for 30 seconds after their link broke. The same `key` in `admit` gets the same players back. Without a key the players leave with the link.
- **How many.** `players` of `Node.simulation` is how many the room has places for. `players` of `admit` is the most that one machine may have. Zero lets it watch, and `wait: true` lets it watch until there is a place.
- **Whose place is whose.** After a lobby, `reserve: [account, account]` of `Room.open` keeps the places by slot for those keys.
- **A match for its first player.** Read `caller.game` and `caller.props`, decode them, and open the room with them. The props of the room win on every machine.
- **Policies.** Give them to `Room.open`. They run on the authority alone.
- **Moving a match.** `room.save` gives text for `resume` of `Room.open`. It has the keys in it, so keep it secret.

Test the rules over a slow link without a socket. `SessionHost` is the part below a room, for a test that moves both clocks itself. `TestNetwork` delays, loses, repeats and reorders packets on a clock the test owns.

```ts
// test/crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Helm } from "../src/run/controls.ts"
import { RunGame } from "../src/run/run.ts"

const steer: Input.Frame = { actions: { [Helm.Steer.id]: 1 }, groups: [] }
const lamp: Input.Frame = {
  actions: { [Helm.Lamp.id]: { held: false, pressed: true } }, groups: []
}

it.effect("both crew members end on the same run although the pilot's link is slow", () =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(
      Session.online(RunGame, { room: "cove-1", seats: 2, props: { course: "cove" } }), { match: "cove-1" }
    )
    const board = Effect.fn(function*(latency: number) {
      const seat = yield* host.admit()
      const link = yield* TestNetwork.pair({ latency })
      yield* seat.serve(link.server)
      link.advance(latency)
      const client = yield* SessionHost.join(RunGame, link.client, { match: "cove-1", player: seat.player })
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

Commits from the server need an ordered, reliable link. Frames to the server may be repeated or out of order. Check that every client ends on the authority's commit, that an award is given once, and that somebody who comes back finds the same player.

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose what to share

- **Private state.** Every machine of a rollback session holds the whole state. For hidden hands or private objectives declare a view with `Replica.define` from `arcadekit/replication`, list the choices a member may make in its `input`, project it with `.project(Game, { shared, owner })` and give it to `Room.open` as `shows`. The client holds it with `Session.watch("Table", definition, { at: Session.room(room) })` and reads `view` in the branch of a seat, or `views`. Given the projection instead of the definition, `Session.watch` also runs at home on the same screen. Test the packets each member receives.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket, WebRTC, worker and in-memory links with bounded queues. Use `SessionAuth` from `arcadekit/rooms` to verify a caller. Keep matchmaking and invitations in the application.
- **No server.** One player's page can host. It opens the room in `connect` of its `Session.Transport`, lets itself in over `Transport.pair` and the other page over `Transport.invite(exchange)`. The other page calls `Transport.accept(invite, reply)`. The game carries the two strings and names a STUN server in `iceServers`. The hosting player can cheat, and the match ends when they leave, so use a server for rankings.
- **Slow links.** A client predicts `maxPrediction` ticks ahead at most, 12 by default. When a round trip takes longer, its input arrives late. Raise the value in `Room.open`. The pages learn it from the room.
- **Rollback depth.** `session.progress().corrected` is the latest correction as `{ tick, depth }`: the first tick that ran again, and how many did. It is `undefined` until there is one. `rollbacks` and `mispredicted` are totals since the start.
- **Versions.** `version` of `Node.simulation` names the rules. Raise it when the rules or their tables change. A page of another version is refused before the first tick, with the reason `version`.

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
