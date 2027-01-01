# Local and network play

## Several players on one device

Give `Input.layerSeats` one entry for each seat, in place of `Input.layer`. Every seat of the page plays in a match, or those that `playing` of `Session.add` names. `playing` is an Effect of a list of seats, read before every tick, so a second player can join later. `[]` watches. This is the same at home and in a room. Each seat needs a table for every action, and two seats can share one, such as that of a menu. `pad` is the slot of the gamepad of the seat. A seat without it reads every gamepad.

```ts
// src/web/keys.ts
import { Input } from "arcadekit"
import { Helm } from "../run/controls.ts"

const Arrows = Input.bind(Helm, { Steer: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")] })
const Letters = Input.bind(Helm, { Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")] })
export const controls = Input.layerSeats([{ controls: [Arrows], pad: 0 }, { controls: [Letters], pad: 1 }])
```

Decide who a node listens to.

- **One node per player.** `yield* Player.each("Cars", Car)` keeps a car for each player, from when they join until they leave. The car and every node below it are the branch of that player. There `Input.read(Drive)`, `Input.pressed(Drive.Fire)` and `Input.capture([Drive])` mean their controls, and `yield* Player.Me` gives `{ id, slot }`. Pass no player id from node to node. For a lane, a side or a colour, use the `slot`. It stays when somebody else leaves. `yield* Player.here` is `false` while nobody is at the controls of the player. A branch that frees itself stays away until `cars.renew(id)`.
- **One node per player, when you say so.** `yield* Player.group("Menus", Menu)`, then `menus.spawn(id)`.
- **One node for everybody.** `Player.anyone.pressed(Helm.Lamp)` hears every member and brings `{ by }`. `Player.anyone.read(Helm)` gives the strongest of each control, as the [boat](./nodes.md) uses it. To compare players, read `Player.of(id)` for each of `yield* Player.all`.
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
3. Read `match.link` in the view. Its `status` is `connecting`, `live`, `refused`, `lost` or `desynced`. `refused` has a `reason` to act on: `full`, `denied`, `closed`, `version`, `game`, `checkpoint` or `geometry`. While the page gets meshes that a handler made, or the craters in a land, `connecting` has `loading: { got, of }` in bytes to show, and the match goes on without its player. In a game with `authority: "server"` a `live` link can have `loading` too, while a mesh or a crater is on its way. There is no game to read until it is `live`. Nothing reconnects by itself. Spawn the node again to join afresh.
4. Pass `frozen` to `Session.add` to ask for a pause that stops every machine at the same tick. The room must allow it with `pause: { seconds: 30 }`, which is what each player may use over the whole match. While the match is paused, `paused` of the link is `{ by, left }` on every machine and `status` stays `live`. A request that is not allowed has no effect, so show the player that the match goes on.
5. A press or a message that reaches the authority late happens in the next open tick, once. There is no receipt, so read the outcome from the game or from what it announces.
6. Show a score, a winner or a result from the **confirmed** state, which no correction takes back. That is what `match.read` and `match.heard` give the page. What follows the match draws the **prediction** and finds the confirmed state with `Node.confirmed(run.lit)`. On the page, `match.predicted(...)` reads what follows the picture, such as a camera. Start no sound, save or screen from it. `Node.confirmed(alarm.get)` fails when the page has set `alarm` because of a prediction. Set it in a handler of a `.confirmed` signal or in a process that reads only confirmed values.

On the server:

- **Who somebody is.** `caller.pass`, `caller.props`, `caller.room` and `caller.game` come from a client. Decode them with a schema of what you allow. Give `room.admit` a `key` that only the server knows, such as an account.
- **Who comes back.** With `grace: 30` the players of a key stay for 30 seconds after their link broke. The same `key` in `admit` gets the same players back. Without a key the players leave with the link.
- **How many.** `players` of `Node.simulation` is how many the room has places for. `players` of `admit` is the most that one machine may have. Zero lets it watch, and `wait: true` lets it watch until there is a place.
- **Whose place is whose.** After a lobby, `reserve: [account, account]` of `Room.open` keeps the places by slot for those keys.
- **A match for its first player.** Read `caller.game` and `caller.props`, decode them, and open the room with them. The props of the room win on every machine.
- **Policies.** Give them to `Room.open`. They run on the authority alone.
- **Moving a match.** `room.save` gives text for `resume` of `Room.open`. It has the keys in it, so keep it secret.

Test the rules over a slow link without a socket. Open the room and one page for each player in the test. `TestNetwork` delays, loses, repeats and reorders packets. Nothing has a clock of its own, so the test ticks the pages, the links and the room.

```ts
// test/crew.test.ts
import { expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { Helm } from "../src/run/controls.ts"
import { RunGame } from "../src/run/run.ts"
import { HelmKeys } from "../src/web/keys.ts"

/** A page with nothing but the shared run. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.gen(function*() {
    return { run: yield* Session.add("Run", RunGame, { at: Session.room("cove-1"), props: { course: "cove" } }) }
  })
}) {}
const DeckView = Browser.node(Deck, h => h.main())

it.effect("both crew members see the same run although the pilot's link is slow", () =>
  Effect.gen(function*() {
    const room = yield* Room.open(RunGame, { name: "cove-1", props: { course: "cove" } })
    const links: TestNetwork.Link[] = []
    const board = Effect.fn(function*(latency: number) {
      const link = yield* TestNetwork.pair({ latency })
      links.push(link)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
      return yield* Story.run(DeckView).pipe(
        Effect.provide(Input.layer(HelmKeys)), Effect.provideService(Session.Transport, { connect: () => Effect.succeed(link.client) })
      )
    })
    const pilot = yield* board(3), keeper = yield* board(0)
    const sail = Effect.fn(function*(ticks: number) {
      for (let tick = 0; tick < ticks; tick++) {
        yield* pilot.tick()
        yield* keeper.tick()
        for (const link of links) link.advance()
        yield* Effect.yieldNow
        yield* room.advance
        yield* Effect.yieldNow
      }
    })

    yield* sail(20)
    yield* pilot.hold(0, Helm.Steer, 1)
    yield* sail(150)
    yield* pilot.hold(0, Helm.Steer, 0)
    yield* sail(20)
    yield* keeper.press(0, Helm.Lamp)
    yield* sail(20)

    // The keeper sailed on with a guess of what the pilot does, and was corrected.
    const { rollbacks } = Option.getOrThrow(yield* keeper.read(deck => deck.run.progress))
    expect(rollbacks).toBeGreaterThan(0)
    for (const { read } of [pilot, keeper]) {
      const seen = yield* read(deck => deck.run.read(({ boat, lit }) => Effect.all({ boat, lit })))
      expect(seen).toEqual(Option.some({ boat: 280, lit: 1 }))
    }
  }))
```

Commits from the server need an ordered, reliable link. Frames to the server may be repeated or out of order. Check that every client ends on the authority's commit, that an award is given once, and that somebody who comes back finds the same player.

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose what to share

- **Let the server run a large game.** Every machine of a match runs the whole game and holds its whole state, unless the game says `authority: "server"` in `Node.simulation`. Choose that for many players and large worlds. It also lets a game hide something, such as a hand of cards. `known` of `Node.state`, `Known.only` and `Known.reveal` say who may know something, and the compiler checks the rules that read it. `Room.open` sends each page of such a game only what its players may know, and `Session.add(name, Game, { at: Session.room(room) })` joins it as usual. The page runs ahead on what it knows, so input shows at once. A rule that asks for something unknown or draws at random does nothing there, all of it is taken back, and the room's result comes a round trip later. Put `Known.wait` around the part that has to wait, and `Known.server` around what must not be taken back, such as a death. `shares: [Drive]` in `Node.simulation` lets those who see a player know how that player holds these axes and buttons, never a press, so that others are drawn where they are now. Read them in the branch of that player (`Player.each`) or in a system of a world, because nobody is told once any other node reads them. With around a hundred players, give `Room.open` `packets: 20`: each page gets that many packets a second and runs on by itself in between. Leave it out for a small match. One connection gets one player unless `room.admit` says `players: 2`. Keep what `make` draws at random in a state, because a page draws something else. Say `Known.only` in all nodes of a class or in none. While a mesh or a crater is on its way to a page, its views show what was there before, a rule that needs it waits for the room, and `match.read`, `match.model` and `Node.confirmed` give nothing. A new node with such a mesh in its props or in a state comes when the mesh is there. Until then bodies and rules of the page wait around that place, and so do rules that ask for nodes of its class, also with `known`, `find` or `nearest`. Catch `Unknown` where the types show it. A draw or ground that is not there makes the rule wait whatever it catches. A view in the branch of a seat (`Seat.each`) sees what that player may know, and one outside of the branches what all who sit there may know. Test with `Story.twins(Game, { blind, ticks, one, other })`, which gives the first thing that tells two matches apart, or `undefined`.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket, WebRTC, worker and in-memory links with bounded queues. Use `SessionAuth` from `arcadekit/rooms` to verify a caller. Keep matchmaking and invitations in the application.
- **No server.** One player's page can host. It opens the room in `connect` of its `Session.Transport`, lets itself in over `Transport.pair` and the other page over `Transport.invite(exchange)`. The other page calls `Transport.accept(invite, reply)`. The game carries the two strings and names a STUN server in `iceServers`. The hosting player can cheat, and the match ends when they leave, so use a server for rankings.
- **Slow links.** A client predicts `maxPrediction` ticks ahead at most, 12 by default. When a round trip takes longer, its input arrives late. Raise the value in `Room.open`. The pages learn it from the room.
- **Rollback depth.** `match.progress` has `corrected`, the latest correction as `{ tick, depth }`: the first tick that ran again, and how many did. It is `undefined` until there is one. `rollbacks` and `mispredicted` are totals since the page joined.
- **Versions.** `version` of `Node.simulation` names the rules. Raise it when the rules or their tables change. A page of another version is refused before the first tick, with the reason `version`.

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [Hidden information](https://arcadekit.dev/guides/hidden-information/).
