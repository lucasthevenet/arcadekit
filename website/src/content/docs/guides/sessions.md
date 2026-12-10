---
title: "Sessions"
description: "A session is one peer of a game played on several machines. Learn how to make a session, how far it runs ahead of the network, how to drive it, and what your game must do to play online."
---

A **session** is one peer of a game played on several machines. It makes its app, steps it, and exchanges with the other peers what their players do. One peer can order every tick with [`Session.host`](#let-one-peer-order-the-game) or [`Session.alone`](#play-alone-then-let-a-friend-in), and every other peer joins with `Session.join`. Or every peer orders together with [`Session.make`](#make-a-session) and `Session.connect`. [Several players](../concepts/several-players.md#choose-who-orders) explains when to choose which, [flows](flows.md) shows the common setups, and [detecting drift](detecting-drift.md) covers peers that end up with different games.

## Make a session

```ts
import { Message, Session } from "@arcadekit/net";
import { Action, App, Plugin, Seed } from "arcadekit";
import { Effect, Schema } from "effect";

const Move = Action.define("game/Move", {
  payload: Schema.Struct({ dx: Schema.Int }),
});
const move = Action.handler(Move, function* ({ dx }, { from }) {
  // `from` is the peer that issued it: "ada" or "grace"
});
const Game = Plugin.make("game/Game", { handlers: [move] });
const Duel = App.define({ plugins: [Game] });

const program = Effect.gen(function* () {
  const session = yield* Effect.acquireRelease(
    Session.make(Duel, {
      me: "ada", // this machine's player
      others: ["grace"], // everyone else: grace's machine has me: "grace", others: ["ada"]
      hz: 60, // the ticks a second, the same everywhere
    }).pipe(Seed.withSeed(1)), // or a save, as App.make takes it
    (made) => made.close // closes its app with the program's scope
  );

  yield* session.app.enqueue(Move, { dx: 1 }); // as in a single-player game

  const send = (message: Message.Message) => {};
  yield* session.tick(); // true if the tick ran, false if it is waiting for a peer
  for (const message of session.outgoing()) {
    send(message); // to every other peer
  }
}).pipe(Effect.scoped);
```

Everything a multiplayer game needs is in `@arcadekit/net`, a package of its own beside `arcadekit` (`npm install @arcadekit/net`), so a single-player game installs none of it. `Session.make` takes the game, as `App.make` does, and makes the session's app with it. `session.app` has no `tick` and no `dispatch`, since either would move this machine's game alone, so stepping it yourself doesn't compile. Its world, its `enqueue`, its saves and its recordings are an app's. It has no `close` either. `session.close` closes it, as `app.close` closes an app.

Pass each message from another peer to `session.receive(message)`. Usually a [room](rooms.md) carries messages both ways and a driver steps the session, so your game never calls these itself. To carry messages some other way, turn them into bytes with `yield* Message.encode(message)` and back with `Message.decode(bytes)`, which returns an `Exit`. Each fails with `Message.Invalid` for what isn't a message.

- Every peer makes its session from the same names and seed. A game whose players gather first, in a [lobby](lobbies.md) of a game a host orders, makes each match from what the lobby says it began with, once each peer is sure of it: [a game every peer orders](lobbies.md#a-game-every-peer-orders) shows how.
- Make every peer alike: the same game, the same seed or save, the same `alike`, the same `hz` and the same peer names. A peer made with another game, `alike`, `hz`, names or starting tick stops every peer with `Drift.Unlike`. A different seed shows as `Drift.Drifted`. See [detecting drift](detecting-drift.md).
- A session begins at whatever tick its app does, so a game can start from a save that every peer loaded.
- Give each peer its own name as `me`, and every other peer's name in `others`, in any order. A name given twice, as `me` and in `others` or twice in `others`, doesn't compile when the compiler knows the names. When it knows them only as strings, `Session.make` throws.
- Every peer sends one message per tick, usually empty, which tells the others it has nothing more for that tick.
- Messages can arrive in any order and more than once. A duplicate, or a message from a name that isn't one of the other peers, is dropped. A message with actions for a tick that ran without them makes the session rewind and run that tick again, as [run ahead of the network](#run-ahead-of-the-network) shows.
- `session.waitingFor` names the peers the next tick is waiting for. The peers are fixed, though one can [leave](#leave-a-game), and every message must arrive. [Choose who orders](../concepts/several-players.md#choose-who-orders) explains why.
- A session's tick runs the input stage first, as a driver does before an app's tick. A key pressed while the peer waits for another goes into its next message.

## Run ahead of the network

```ts sketch
const session =
  yield *
  Session.make(Duel, {
    me: "ada",
    others: ["grace"],
    hz: 60,
    delay: 0, // how many ticks pass before a player's own action applies
    ahead: 8, // how many ticks it may run past what every peer has sent
  }).pipe(Seed.withSeed(1));
```

A session runs ahead with [rollback](../concepts/several-players.md#rollback-predicts-and-rewinds) by default. Two options say how far it sends and runs ahead:

| Option | Default | What it does |
| --- | --- | --- |
| `ahead` | `8` | How many ticks the session may run past what every peer has sent. It is also the furthest a rewind goes back. With `0`, the session predicts nothing, captures nothing and never rewinds. It plays in lockstep, and runs a tick only once every peer has sent its actions for it |
| `delay` | `0`, or `2` when `ahead` is `0` | How many ticks pass between issuing an action and applying it. Each peer can use its own value |

- A peer that has run `ahead` ticks past what every peer has sent waits, and `session.waitingFor` says for whom.
- A delay of a tick or two spares the other peers a rewind for every move, at the cost of that much input lag for the local player. In lockstep, a delay of 0 would wait for the network on every tick, and a network slower than `delay` slows the game to its pace.
- `session.confirmed` is the number of final ticks. Any later tick may still be resimulated. `session.stats.rewinds` and `session.stats.resimulated` measure the cost.
- A message with no actions for a tick that already ran costs nothing, since the prediction was right.

Before each tick it isn't sure of, the session captures the game with [`Timeline.capture`](capturing-and-rewinding.md). It releases the capture once every peer has sent their actions for that tick. `session.stats.kept` is the number of captures it holds, never more than `ahead`. `session.stats` holds what a debug overlay shows beside it: the messages held, those some peer hasn't heard, the hash checks waiting for an answer, the rewinds and the ticks resimulated.

- A tick every peer has already sent actions for isn't captured, so a fast network costs nothing.
- A capture copies what changed since the last one, and a rewind copies back what changed since the moment. A world that changes much each tick pays that on each uncertain tick. See [performance](performance.md#hashing-snapshots-and-rewinds).
- When the game can't be captured, because a field holds a value no snapshot can store, the tick doesn't run, and `session.tick()` fails with `Save.Refused`.

## Drive a session

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Schedule } from "effect";

const Duel = App.define({ plugins: [Plugin.make("game/Game", {})] });
const status = document.querySelector("#status")!;
const say = (text: string) =>
  Effect.sync(() => {
    status.textContent = text;
  });

const program = Effect.scoped(
  Effect.gen(function* () {
    const room = yield* Room.join({
      relay: "wss://relay.example.com/rooms",
      room: "blue",
      me: "ada",
    });
    const run = yield* Driver.start(
      Effect.gen(function* () {
        const session = yield* Session.make(Duel, {
          me: "ada",
          others: ["grace"],
          hz: 60,
        }).pipe(Seed.withSeed(1));
        return yield* Session.connect(session, room, { channel: "duel" });
      })
    );
    const online = run.app;
    // What the page says while it waits, for as long as the run.
    yield* Effect.forkScoped(
      Effect.repeat(
        Effect.suspend(() =>
          say(
            online.waitingFor.length === 0
              ? ""
              : `Waiting for ${online.waitingFor.join(", ")}`
          )
        ),
        Schedule.spaced("250 millis")
      )
    );
    return yield* run.join;
  })
).pipe(
  Effect.catchTags({
    DriftDrifted: (drifted) =>
      say(`The game went out of sync at tick ${drifted.tick}.`),
    SessionAwayTooLong: (away) =>
      say(`${away.peers.join(", ")} left the game.`),
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

`Session.connect` opens a channel of a [room](rooms.md), connects the session to it, and returns the session connected, which a driver steps in the session's place. The driver ticks it `hz` times a second, the rate every peer is made with, and draws the game through it. A driver of a session takes neither `hz` nor `ticks`, and giving it either doesn't compile.

- The connection is the session and more: its `app`, `waitingFor`, `confirmed`, `drifted` and `stats` are the session's, and `away` lists the peers the channel said left. `Driver.start` hands it back as `run.app`, where a page reads what to show the player.
- What ends the game is a failure of the run's `join`, caught by its tag: `"DriftDrifted"` and `"DriftUnlike"` for peers that are [no longer playing one game](detecting-drift.md), `"SessionAwayTooLong"` for a peer that stayed away, `"RoomClosed"` for a socket closed for good, and `"SaveRefused"` for a game that can't be captured.
- Its `close` closes the session and its channel, so the other peers hear that this one went, and leaves the room open. The run closes it when it ends, as it closes an app.
- Key presses, the UI and `session.app.enqueue` all feed this peer's next message, as in a single-player game.
- `session.tick()` takes no delta. Each tick simulates `1 / hz` seconds.

## Keep peers in step

Two machines' clocks never run at quite the same rate. A peer whose clock runs fast would run ahead of the others until it had to wait for them, and they would rewind for each of its moves. `session.lead` says how many ticks a peer is ahead of the peer furthest behind it, from the messages that arrived. Each peer says in its messages how far ahead it found itself, so the time a message takes cancels out.

A driver runs a session's ticks at half their rate while its `lead` is 2 or more, so the others catch up. A program that steps a session by hand reads `session.lead` and waits a tick itself.

## Let one peer order the game

```ts
import { Room, Session } from "@arcadekit/net";
import { Action, App, Plugin, Seed } from "arcadekit";
import { Effect, Schema } from "effect";

const Move = Action.define("game/Move", {
  payload: Schema.Struct({ dx: Schema.Int }),
});
const move = Action.handler(Move, function* ({ dx }, { from }) {
  // Move the hero of `from`.
});
const joined = Action.handler(Session.Joined, function* (_, { from }) {
  // Give `from` a hero.
});
const left = Action.handler(Session.Left, function* ({ vanished }, { from }) {
  // Take the hero of `from` away.
});
const Duel = App.define({
  plugins: [Plugin.make("game/Game", { handlers: [move, joined, left] })],
});
const relay = "wss://relay.example.com/rooms";

// The server begins the game alone, and plays nothing.
const server = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "server" });
  return yield* Session.host(Duel, room, {
    channel: "duel",
    hz: 60,
    plays: false,
  }).pipe(Seed.withSeed(1));
});

// Each player joins it, at any tick.
const player = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "ada" });
  return yield* Session.join(Duel, room, {
    channel: "duel",
    host: "server",
    hz: 60,
  });
});
```

`Session.host` begins a game that one peer orders instead of every peer: a player's, or a server's with `plays: false`. Every other peer joins it with `Session.join`, whenever it comes. The host lets it in, issues `Session.Joined` from it on its next tick, and sends it a save of the game from after that tick, then every turn. Each other peer sends the host alone what its player issued, with the tick it applied it on. The host puts it on that tick, or on the next tick it runs once that one has passed, runs that tick, and sends every peer what the tick held.

- No peer waits for another, and the host waits for nobody. A peer whose socket dropped catches up when it is back, and what its player did meanwhile lands on later ticks, as long as it was away, until its room had the channel open again, for less than its host's `awayFor` less a second and a trip there and back. One that was coming in catches up when it was away for less than its host's `awayFor` less two trips there and back. The host may let go of one away longer, and its tick or its join fails with `Session.Dropped`. A peer fails with `Session.AwayTooLong` only when its host says nothing for its `awayFor`: once it is in, while its host is away, and as it asks to come in, since the host answers each of its asks, once a second, while it decides on it.
- A peer runs ahead of the turns its host sent, so its player sees its own move on the next tick, as [see your own move at once](#see-your-own-move-at-once) shows. It takes no `delay`.
- On each tick of its driver, a peer runs four ticks at most, the turns the host has sent that it hasn't run first. One far behind gains three ticks on each, so it makes up a second of play in a third of one. Its `lead` is 0, so a driver never slows it down.
- A turn carries what fits in one frame a relay takes: up to 61,374 bytes of actions, each reckoned as it takes on a turn of its own, so a turn of many small actions carries fewer. The host takes one action from each peer in turn, from another peer first on each tick, and leaves what doesn't fit for the next turn, so a peer that issues a lot holds up nobody else. A peer dies on an action too large for any turn.
- A peer sends its host up to 16 frames, 983,040 bytes, of what its player issued that it hasn't found on a turn, and more as it finds them. The host holds that much of what a peer sent, whatever order it arrives in, so it takes all a peer sends, over a wire that holds frames back or brings them twice too. A peer sends what it hasn't found again when its host comes back to the channel, and when its host's turns have carried none of it for a second.
- A peer's `stats.unheard` is how many of its player's actions it hasn't found on a turn. One that grows tick after tick says the game issues more than the turns carry.
- The channel's name takes 1,024 bytes at most. `Session.host` and `Session.join` die on a longer one.
- The game's `alike` goes in a frame beside the host's name, and takes about 61,400 bytes at most, less what that name takes. `Session.host` and `Session.join` die on a longer one, naming how long it is and may be.
- A relay admits 8 peers to a room unless told otherwise: a game of more peers, a server among them, raises `maxPeers` in `Relay.make`.
- A peer that joins a host whose game is another, or runs at another `hz` or with another `alike`, fails with `Drift.Unlike`, and so does one that asks a peer that isn't the host, which says who is. It asks once a second, and when its channel hears the host is on it, and is answered once a second at most.
- Each peer compares its world's hash with the host's at the ticks it is sure of, and one that differs stops with `Drift.Drifted`, alone.
- Nobody takes the host's place. When the host leaves, the game ends for every peer.

## See your own move at once

```ts
import { Room, Session } from "@arcadekit/net";
import { App } from "arcadekit";
import { Effect } from "effect";

const Duel = App.define({});
const relay = "wss://relay.example.com/rooms";

const player = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "ada" });
  return yield* Session.join(Duel, room, {
    channel: "duel",
    host: "server",
    hz: 60,
    // How many ticks it may run past the turns its host sent.
    ahead: 8,
  });
});
```

A peer that joins a host runs ahead of the turns the host sent, with what its own player issued for them, so its player sees each of its moves on the next tick, as with one player. It tells the host the tick it applied each action on, and the host puts the action on that tick.

- The host puts an action on the tick the peer named while that tick is still to come, in the order the peer issued them. It puts it on the tick a second ahead when the peer named one further, and on the next tick it runs when the tick named has passed.
- A peer leads its host by as many ticks as its words take to arrive, and one more, so that they arrive in time. The host tells it how early they come, in a frame of 12 to 15 bytes, once in each quarter of a second in which the peer said anything: four times a second while its player acts on every tick, and once a second while it does nothing, since a peer says where it is once a second. A host of 64 such peers, half of them acting on one tick in fifteen, sent about 97 of these frames a second, 1,260 bytes in all. The peer runs one tick on each tick of its driver as a rule, two or more while it gains a lead, none on every other one while it gives one up, and four at most, the host's turns first.
- A turn that holds other actions than the peer ran its tick with, another player's move most often, sends the peer back to before that tick, and it runs the ticks since again, as a session that [runs ahead of the network](#run-ahead-of-the-network) does. `stats.rewinds` and `stats.resimulated` count them, and `stats.kept` the moments it holds, never more than `ahead`, whatever order the turns come in.
- `ahead` is 8 by default, which holds while a peer's words and its host's turns take 8 ticks or less there and back, from the tick each is sent on to the tick the other end reads it: 133 ms at 60 ticks a second, 267 ms at 30. On a longer trip, its moves come too late for the ticks it named. The host puts each on the next tick it runs, and the peer goes back for it. In the tests, a trip of 8 put each of 600 moves on the tick it named, however it split between the two ways, and a trip of 9 put none there.
- The slowest trip counts, not the average. Over a hub that held each frame 1 to 6 ticks at random, a trip of 7 on average and 12 at most, 487 to 509 of a peer's 600 moves came too late.
- Once a peer runs `ahead` ticks past the first turn it is missing, it waits, and `waitingFor` names its host, until that turn comes.
- `confirmed` is the first tick a peer may not be sure of. It is sure of each tick it ran with its host's turn, up to the first it ran before the turn came, or ran with other actions than the turn holds. It compares its world's hash with its host's up to there alone, so a guess the host's turn undoes never stops it with `Drift.Drifted`.
- The frame stage draws and plays each tick as it runs, sure or not, as [prepare a game for online play](#prepare-a-game-for-online-play) says.
- A peer that leaves stands, once its `leave` says true, just after the last tick it ran as its host did: the tick that holds its `Session.Left`, for a game that handles it, and otherwise the last turn it has. The ticks it guessed past that one never happened, and are gone from its world.
- A peer's recording holds its host's turns up to `confirmed`, and its own guesses past it, as it ran them. It plays back alone with `Replay.verify`, mid-game or at the end.
- A watcher runs only the host's turns, whatever its `ahead`.

In the tests, over a hub that steps once a tick, a peer whose words took 1 to 4 ticks each way found its lead within half a second, and put each of 600 actions on the tick it named without going back once. When its words began to take twice as long, its actions were on the ticks it named again 12 ticks later. When they took half as long again, its lead was back down a second and a half later.

A peer that runs ahead captures its game before each tick it runs without its host's turn, and runs ticks again each time it goes back. In a match of 48 at 30 ticks a second, with 100 movers and each player acting on one tick in ten, a turn nearly always held another player's move, so a peer went back on every tick. On the machine these were measured on, under Node:

| Frames take, each way | `ahead` | Ticks run again a second | A tick took |
| --------------------- | ------- | ------------------------ | ----------- |
| 3 ticks, 100 ms       | 0       | 0                        | 63 µs       |
| 3 ticks, 100 ms       | 8       | 150                      | 195 µs      |
| 5 ticks, 167 ms       | 0       | 0                        | 53 µs       |
| 5 ticks, 167 ms       | 8       | 240                      | 271 µs      |
| 9 ticks, 300 ms       | 0       | 0                        | 45 µs       |
| 9 ticks, 300 ms       | 8       | 240                      | 275 µs      |

`packages/net/bench/net.ts` prints this table with `node --import tsx --conditions=source bench/net.ts matches`. Join with `ahead: 0`, and the peer runs only the turns its host sent, as a watcher does: its player sees a move once it has been to the host and back. Do so for:

- A game a save can't capture, whose tick otherwise fails with `Save.Refused`.
- A game that reads what a save doesn't hold, whose ticks otherwise run differently the second time and stop the peer with `Drift.Drifted`. `Session.syncTest` finds such a tick. See [testing several peers](testing-peers.md#check-that-a-rewind-runs-the-same).
- A game whose tick costs too much to run several times a frame.

## Decide who comes in

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Seed } from "arcadekit";
import { Effect, Schema } from "effect";

const Duel = App.define({});
const relay = "wss://relay.example.com/rooms";

// What a player says as it asks, and what the server may refuse it with.
const Ticket = Session.entry({
  hello: Schema.Struct({ ticket: Schema.String }),
  refusal: Schema.Struct({ full: Schema.Boolean }),
});

const server = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "server" });
  const tickets = new Set(["t-1", "t-2"]);
  return yield* Session.host(Duel, room, {
    channel: "duel",
    hz: 60,
    plays: false,
    entry: Ticket,
    // Beside the ticks: no tick waits for it.
    admit: ({ hello }) =>
      tickets.delete(hello.ticket) ? Effect.void : Effect.fail({ full: true }),
  }).pipe(Seed.withSeed(1));
});

const player = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "ada" });
  return yield* Session.join(Duel, room, {
    channel: "duel",
    host: "server",
    hz: 60,
    entry: Ticket,
    hello: { ticket: "t-1" },
  });
});
```

A host lets in every peer that asks, unless it has `admit`.

- `admit` runs beside the host's ticks, never in one, and no tick waits for it, so it may take its time, read the host's `app`, or ask a matchmaker about a ticket. The host runs it one at a time for a name, and once a second at most for a name however often that name asks. It issues `Session.Joined` from the peer on the first tick after `admit` succeeds.
- While `admit` runs, the peer asks again once a second with the same ask, and the host answers each that it is there, so the peer waits as long as `admit` takes. To a peer back on its channel after its socket dropped, and not in its game, the host says its last answer again at once, unasked. A peer that stops asking, as a join that is interrupted does at once, is forgotten after the host's `awayFor`, and its `admit` interrupted, and the name is free on the tick after that `admit` has ended. One the game made uninterruptible ends when it returns, and one that never returns holds its name for good. One that stopped just before `admit` let it in comes in all the same: `Session.Joined` from it, then `Session.Left`, vanished, within the host's `awayFor`.
- The host answers a copy of an ask as it answered the ask, without running `admit` again: the same refusal, until it has heard none for its `awayFor`; the save again, to a peer it let in that has none of it yet; and, to a peer it let in and let go of since, that it is gone, so that `Session.join` fails with `Session.Dropped` and the peer may ask again. One ask is let in once. The host reads the hello of the ask it decides on alone: a copy costs it a decode of the rest and a lookup.
- An `admit` that dies refuses the peer with no reason, a `Session.JoinRefused` whose `refusal` is undefined, and the host logs the defect.
- `Session.entry` describes what a peer says as it asks, `hello`, and what `admit` may fail with, `refusal`. The host and every peer that joins it give the same one. Without a `refusal`, `admit` can't refuse anyone.
- Each goes in a frame a relay takes, in its JSON form: a hello of about 61,400 bytes at most, less what the game's `alike` takes, and a refusal of 61,419 bytes at most. `Session.join` dies before it asks with a longer hello. The host refuses with no reason a peer whose refusal is longer, and its tick dies once it has answered the other asks it decided on. Each death names how long the hello or refusal is and may be. Say a ticket, or a code the host looks up.
- A refused peer's `Session.join` fails with `Session.JoinRefused`, whose `refusal` is what `admit` failed with, and it may ask again. The host issues nothing for it, so nothing of it is in the game or in any recording.
- A peer that joins with `watch: true` is sent the save and every turn, and is in the game for nobody: the host issues no `Session.Joined` or `Session.Left` from it, and drops what its app issues.
- The host takes a save of its game after the tick that holds a peer's `Session.Joined`, and sends it to that peer in pieces of a frame each, no more than 16 frames ahead of what the peer has, then every turn after it. One save serves every peer that came in on that tick. The peer's recordings begin from its save, and play back alone with `Replay.verify`.
- Taking the save costs the host that tick. On the machine these were measured on, under Bun, the host's longest tick while a peer came in was 1 to 4 ms for a save of 304 KB, 6 to 7 ms for 3.2 MB, and 12 to 16 ms for 6.4 MB. Through the example relay on that machine, a peer was in with a save of 304 KB in 44 to 82 ms, and of 3.2 MB in 208 to 310 ms.
- 48 peers with names as long as a relay lets them be, asking within one second over a hub that held frames up to 6 steps, were all in by the 39th tick.

## Play alone, then let a friend in

```ts
import { Room, Session } from "@arcadekit/net";
import { Action, App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Schema } from "effect";

const Move = Action.define("game/Move", {
  payload: Schema.Struct({ dx: Schema.Int }),
});
const move = Action.handler(Move, function* ({ dx }, { from }) {
  // Move the hero of `from`.
});
const joined = Action.handler(Session.Joined, function* (_, { from }) {
  // Give `from` a hero.
});
const left = Action.handler(Session.Left, function* ({ vanished }, { from }) {
  // Take the hero of `from` away.
});
const Duel = App.define({
  plugins: [Plugin.make("game/Game", { handlers: [move, joined, left] })],
});
const relay = "wss://relay.example.com/rooms";
const invite = document.querySelector<HTMLButtonElement>("#invite")!;

// Ada plays from the menu at once, alone, and invites a friend when she
// likes: the same game goes on.
const ada = Effect.gen(function* () {
  const run = yield* Driver.start(
    Session.alone(Duel, { me: "ada", hz: 60 }).pipe(Seed.withSeed(1))
  );
  yield* Effect.callback<void>((resume) => {
    invite.onclick = () => {
      resume(Effect.void);
    };
  });
  const room = yield* Room.join({ relay, room: "blue", me: "ada" });
  yield* run.app.open(room, { channel: "duel" });
  return yield* run.join;
}).pipe(Effect.scoped);

Browser.runMain(ada, { target: document.querySelector("canvas")! });

// Her friend joins it, as any game a host orders.
const grace = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "grace" });
  return yield* Session.join(Duel, room, {
    channel: "duel",
    host: "ada",
    hz: 60,
  });
});
```

`Session.alone` begins a game a host orders with no room: its player plays it alone until `open` lets others in, on a room it joins then. It is the game `Session.host` begins, with the same plugin and handlers: the host issues `Session.Joined` from itself on its first tick, its player's moves go on its ticks through `app.enqueue`, and a friend joins with `Session.join` as into any game a host orders. `Session.host(game, room, options)` is `Session.alone` opened at once on `room`, for a server and for a program that has its room first. It returns the same connection, which may be shut, played alone and opened again.

- `open(room, options)` takes what `Session.host` takes for others: `channel`, `alike`, `awayFor`, `entry` and `admit`. The app goes on as it was, the same object, with the same world, the same entities and its ticks counted on. `open` saves and loads nothing; a peer that comes in costs a save, as with any host.
- Alone, the game opens no channel and says nothing. A friend that asked before it opened comes in as soon as its join hears the channel open: over a hub whose frames take a tick, 3 ticks after `open`.
- `room` is the room the game is open on, or undefined while it is played alone. A page reads it between ticks to offer "Invite a friend" or "Close the party".
- `shut` closes the party. Each peer in the game is told the host no longer counts it, and its tick fails with `Session.Dropped` when that reaches it, within a few ticks. A friend cut off as the game is shut, or whose channel says the host went before the word arrives, fails with `Session.AwayTooLong` after its `awayFor` instead. The host issues `Session.Left` from each, vanished, on its next tick, refuses each that asks, interrupts its `admit`, closes the channel, and goes on alone. The game may be opened again, on the same room or another.
- What uses the channel or changes it takes its turn: a tick open to others, and `open`, `shut`, `leave` and `close` called from a page's button, between ticks or from another fiber. Each waits for a tick open to others in flight and for the others before it, and returns once done: the game is open when `open` returns, and shut when `shut` returns, so a party's scope lets its room go after its `shut`.
- The game's own handler or system can't wait, and an `open` or a `shut` it calls uses no channel: it returns at once, and `room` says at once what it asked for. The game's ticks make it so. In a tick of a game open to others, it takes effect as the tick ends, once the tick has sent all it made, and an `open` after a `shut` opens then: a handler moves the party to another channel or room in one tick. In a tick played alone, which uses no channel, or in a frame drawn between ticks, it takes effect before the next tick runs. A handler that shuts the game doesn't let the room go in that tick, whose channel the tick still uses. A `leave` a handler calls sends its farewell at once. A `close` it calls closes the connection at once: the tick dies of it when the game is open to others, or is to be, and each tick after it dies.
- The room must last as long as the game is open on it: a tick after the room is let go dies. A party in a scope shorter than the game's shuts before that scope ends.
- A room that closes for good while the game is open leaves it alone, as `shut` does, saying nothing. The player plays on; each friend's game ends with `Session.AwayTooLong` after its `awayFor`; and `open` may be called again with another room. A game `Session.host` made for its room fails with `Room.Closed` instead, on that room and on each it is opened on later, and `shut` then lets it go on alone.
- `open` dies when `room.me` isn't the host's `me`, on a game that is open already or is to be, on a connection that was closed, on a game its player left with `leave`, and on a channel's name or an `alike` too long, as `Session.host` does. One a handler calls opens later, as its tick ends or before the next runs, and the tick that opens it dies when the room has a channel of that name open already.
- A tick played alone runs all its player issued before it, of any size. Once the game is open, what a turn can't carry goes on the next ticks, and an action too large for a turn alone kills the tick it lands on: one issued since it opened, or one issued alone that no tick played alone ran before `open`.
- The host's recording plays back alone with `Replay.verify`, across all of it: alone, open, peers coming and going, shut and open again. So does each friend's, from its save.

A game that is never played with others is simpler with `Driver.run(game)`. A tick played alone costs about what the same game's tick costs under `App.make`, since it makes no turn and measures nothing. On the machine these were measured on, under Node, a game of 1,000 entities, two systems and an action from its player on each tick took 35.5 µs a tick played alone, 34.5 µs under `App.make`, and 92 µs open with nobody in, which makes a turn of each tick and sends it. `packages/net/bench/net.ts` measures the three, as `appTick`, `hostAlone` and `hostOpen`.

## Keep playing in a background tab

```ts sketch
Browser.runMain(program, {
  target: document.querySelector("canvas")!,
  whenHidden: "play",
});
```

A page pauses its frame loop while it is hidden, as when its player shows another tab, and the other peers wait for a peer that is paused. With `whenHidden: "play"`, a co-op game goes on while one player looks at another tab, and that player's peer keeps sending and receiving on every tick.

- While the page is shown, the loop follows its repaints, as without the option.
- While it is hidden, a worker's timer calls the loop 60 times a second, since a hidden page slows its own timers to once a second. `Driver.Display` never says the page is hidden.
- While it is hidden, Effect's scheduler runs what it queues in tasks that a `MessageChannel` posts, which a hidden page doesn't slow down. A WebSocket's messages go out and come in on every tick.
- The frame stage runs in each frame, though nobody sees it. The page's sound sleeps until the page is shown again.
- A timer of the game's own, such as `Effect.sleep`, still fires at most once a second while the page is hidden.
- The worker runs a script from a Blob URL. A page whose Content Security Policy restricts workers must allow `worker-src blob:`.
- `Browser.layerDisplay({ whenHidden: "play" })` is this display alone, given to one run, and leaves the rest of the page as it is. A session that plays on [the canvas of a UI](ui.md#play-a-session-on-the-canvas), beside runs that pause with the page, is started under it.

A single-player game leaves the option out, and pauses while nobody sees it.

## Draw from this player's point of view

A frame system reads who plays at this machine with `yield* Me`, to draw the game as that player sees it. Here the camera follows the player's own hero:

```ts
import {
  Action,
  Commands,
  Component,
  Field,
  Me,
  Query,
  System,
} from "arcadekit";

const Hero = Component.define("game/Hero", {
  owner: Field.json<string | undefined>(undefined), // who plays it
  x: Field.f32,
  y: Field.f32,
});
const Heroes = Query.all(Hero);

const Join = Action.define("game/Join");
const join = Action.handler(Join, function* (_, { from }) {
  // The hero is the player's who issued the action.
  (yield* Commands.spawns(Hero)).spawn(Hero.of({ owner: from, x: 0, y: 0 }));
});

const Camera = System.local(() => ({ x: 0, y: 0 }));

const Follow = System.frame("game/Follow", function* () {
  const me = yield* Me; // "ada" on ada's machine, "grace" on grace's
  const camera = yield* System.Kept(Camera);
  (yield* Query.View(Heroes)).each((hero) => {
    if (hero.owner === me) {
      camera.x = hero.x;
      camera.y = hero.y;
    }
  });
});
```

- In a session, `Me` is the session's `me`. An input system reads it too.
- In an app made with `App.make`, `Me` is `undefined`, the same as the `from` of an action that the app issued itself. A game that marks each player's things with `from`, as `join` does, finds the player's own by `Me` alone and in a session.
- A system of the tick, an action's handler, a state's hook or a plugin's setup that requires `Me` doesn't compile. Each peer has its own `Me`, and every peer runs the same tick. A handler reads its action's `from`.

## Leave a game

```ts
import { Room, Session } from "@arcadekit/net";
import { Action, App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

// What leaving does is the game's own: every peer applies it.
const Leave = Action.define("game/Leave");
const leave = Action.handler(Leave, function* (_, { from }) {
  // `from` is the peer that left: take its hero out of the game
});
const Game = Plugin.make("game/Game", { handlers: [leave] });
const Raid = App.define({ plugins: [Game] });
const program = Effect.scoped(
  Effect.gen(function* () {
    const room = yield* Room.join({
      relay: "wss://relay.example.com/rooms",
      room: "blue",
      me: "ada",
    });
    const run = yield* Driver.start(
      Effect.gen(function* () {
        const session = yield* Session.make(Raid, {
          me: "ada",
          others: ["edsger", "grace"],
          hz: 60,
        }).pipe(Seed.withSeed(1));
        return yield* Session.connect(session, room, { channel: "raid" });
      })
    );
    // Ten minutes in, this peer leaves.
    yield* Effect.sleep("10 minutes");
    yield* run.app.app.enqueue(Leave);
    // Until every other peer has heard it.
    yield* run.app.leave;
    yield* run.stop;
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

A peer leaves with `online.leave`, and the others play on without it. What leaving does is up to the game, with an action of its own that the peer enqueues first.

- `leave` makes this peer's messages up to its last tick, the one its next message would be for, and flags the last one as its last. What the player issued since its previous message, `Leave` here, applies on that tick on every peer, with this peer as `from`. Take its hero out there, as any action would.
- Once a peer has every message of the one that left, no later tick waits for it, and no hash check waits for its hash. Each peer's `left` lists it, and its `waitingFor` and `away` never do. Its socket closing fails no tick with `Session.AwayTooLong`.
- `online.leave` sends the last messages, then waits until every other peer has heard them. It sends them again to a peer that joins again after its socket dropped. It waits for as long as `awayFor`, and succeeds with whether every other peer heard them. A menu's Leave button runs it in a `Command.Service` of the game's own, since it waits for the network.
- The peer that left runs ticks up to its last, and no more. Its page ends the run once `leave` is done, here by stopping it.
- A session stepped by hand leaves with `session.leave`. It puts the last messages in `outgoing`, and keeps them for `resend` until every other peer has heard them.

In a game every peer orders, a peer that crashes, or whose tab closes, says nothing, so the others wait for it. After `awayFor`, the game ends for every peer with `Session.AwayTooLong`. Dropping such a peer needs every peer left to agree on its last tick, which a session doesn't do.

In a game a host orders, the host decides that a peer went, and issues `Session.Left` from it on a tick every peer runs, for a game that handles it:

- A peer that leaves with `leave` runs its ticks until the host has taken all it issued. What it issued last lands, then `Session.Left` from it with `vanished: false`, and `leave` succeeds with true once the peer has run it. A peer cut off as that turn was on its way is sent it again when it is back on its channel, with the turns before it that it hadn't said it has: the host keeps them for its `awayFor` after the peer went. `leave` false means the peer did not hear the host do it within `awayFor`: the host may still have. It is false too when the `Session.Left` the peer runs says it vanished.
- A peer that gets nowhere for the host's `awayFor` has vanished: one that says nothing, or whose save, or the turns it has, go no further. The host issues `Session.Left` from it with `vanished: true`, and keeps no turn for it. A peer says how far it has the turns once a second however little it plays, and that takes a trip over the wire, so give `awayFor` more than a second and a trip there and back.
- So the host keeps the turns a peer in its game may not have for (⌈P / 16⌉ + 1) × `awayFor` at most, where P is the pieces its save takes: a window of 16 pieces at least each `awayFor` as the peer loads, then `awayFor` for the turns. It sends one peer the window of its save again once a second at most, so a peer that gets nowhere is sent 2 + `awayFor` / 1000 windows of 16 frames at most before the host lets it go.
- When a peer the host forgot speaks again, the host tells it, once a second at most. Its tick fails with `Session.Dropped`, or its `leave` succeeds with false, and it may join again as a newcomer.
- A peer that crashes and joins again under its name goes first: `Session.Left` from it, vanished, then `Session.Joined`.
- A game begun from a save, with `save` given to `Session.alone` or `Session.host`, holds the players of the game the save was taken in, and none of them is in this one yet. On its first tick the host issues `Session.Resumed` from itself, before its own `Session.Joined`, for a game that handles it. A handler takes every player's things away there, as on `Session.Left`, vanished, and each that comes in again is a newcomer. A game begun with no save hears none, and so does a peer that joins, which is sent a save but not begun from one. No other peer can issue it.
- The host's `leave` ends the game for every peer, whose tick fails with `Session.Dropped`, or its join, for one still coming in. A host that left tells each peer that speaks to it the same, once a second at most, while it ticks. Tick it on or `close` it: one that stays on its channel and isn't ticked answers nothing, and a peer that missed its word waits for it. Nobody takes its place.
- A peer's last tick is its host's, unless it is leaving itself, when it stops where it is as its own `leave` says, or lost a turn for good. The host sends every turn before its farewell first, and the peer runs them, its ticks succeeding, and stands on the tick the farewell names with the host's world there. Its tick after that fails. One that runs ahead goes back to the turns it has: the ticks it guessed past them never happen, nor does what its player issued that the host put on no turn. A `leave` or a `shut` from a handler or a system says its farewell as that tick ends, after the tick's turn. A peer the host let go hears so when it next speaks, and runs the turns up to the tick the host names then, or, in a game that handles `Session.Left`, up to the turn that holds its going. One that never speaks again is told nothing, and runs the host's turns on. A turn a peer lost for good, as its socket dropped, ends it on the first tick it lacks, short of its host's last, once the channel says its host went, or once it was ticked `hz` times after the farewell: a second of the game, counted in its ticks and not by a clock. Over a carrier that doesn't keep order, a turn sent before the farewell that comes after those ticks comes too late: the peer has ended short of its host's last tick, and nothing tells it so. A relay's socket keeps order. After the farewell a peer waits for its host no more, and never fails with `Session.AwayTooLong`.

## Prepare a game for online play

- **Check `from`, not the payload.** A handler receives the peer that issued an action. Check permissions against `from`, never against a name in the payload. See [check who issued an action](events-and-actions.md#check-who-issued-an-action).
- **Read each player's controls by name.** Each peer reports its own controls, and the world keeps each player's apart. A tick reads one player's with `Input.Read(control, player)`, for each of `Input.Players`, so each hero follows its own player's stick on every peer. Without a player, a tick reads none of the session's. See [read each player's controls](input.md#read-each-players-controls).
- **Keep everything the simulation reads in the world.** A rewind restores the world and the app's pending work, and nothing else.
  - A variable of a module that a system reads isn't restored, and nothing tells it the game rewound. A counter kept there goes on from the future that the rewind gave up. A tick system can't require a service of your own, which could keep such state. `Session.syncTest` runs each tick twice from the same moment, and names the first system that ran differently. See [testing several peers](testing-peers.md#check-that-a-rewind-runs-the-same).
  - A `Field.transient` field is `undefined` afterwards where something changed its table since the moment, and keeps its value elsewhere. See [capturing and rewinding](capturing-and-rewinding.md).
- **Expect the frame stage to show a prediction.** A game that runs ahead is drawn and heard as predicted.
  - The frame and input stages hear each event and each signal once, however often a session runs its tick. One that a resimulated tick emits again, with the same payload, isn't heard twice. Only what the tick now does differently is heard.
  - After each rewind, their change queries visit only the entities that the given-up ticks or the ticks run again changed, spawned or despawned.
  - A sound for a prediction that is rolled back has already played, and a UI may show a score that is then rolled back. `session.confirmed` tells rendering code which ticks are final.

## Read more

- [Flows](flows.md), [rooms](rooms.md), [relays and wires](transports-and-relays.md), [detecting drift](detecting-drift.md), and [capturing and rewinding](capturing-and-rewinding.md).
- [`examples/server`](../../../../../examples/server): a dedicated server on Node, which hosts a game with `plays: false` for whoever comes, keeps it in a save across restarts, and takes 32 players at once.
- [`examples/party`](../../../../../examples/party): a page that plays alone from its first frame with `Session.alone`, opens its game to friends on a room named by a code, and plays each match a stub matchmaker finds in a room of its own, while its party's stays open.
- [`@arcadekit/net`](/reference/net) in the API reference: [`Session`](/reference/net/Session), [`Message`](/reference/net/Message) and [`Drift`](/reference/net/Drift).
