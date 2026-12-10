---
title: "Several players"
description: "A game runs first and goes online from inside: it joins a room while it runs, a session says who orders its actions, and the lobby is state of the game."
---

A game with **several players** runs the same simulation on each player's machine, and each machine is a **peer**. Peers exchange only the actions their players issue, each stamped with the tick it applies on. Two machines play the same game when both apply the same actions on the same ticks in the same order. A single-player game's action log already records exactly that.

## A game goes online from inside

A game runs first, and its player plays it from the first frame. It goes online when the player asks: it joins a room while it runs, and opens itself to others there. The game goes on through it, with the same world, and its ticks counted on. Nothing about playing with others has to exist before the game does.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";
// The page's "Invite a friend", which says the code the friend types.
declare const invited: Effect.Effect<string>;

export const ada = Effect.gen(function* () {
  // The game runs from its first frame, alone: a session of one.
  const run = yield* Driver.start(
    Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
  );
  const code = yield* invited;
  // It joins a room while it runs, and the same game is open on it.
  const room = yield* Room.join({ relay, room: code, me: "ada" });
  yield* run.app.open(room, { channel: "arena" });
  return yield* run.join;
});

// A friend joins the game as it is then, by the code.
export const grace = (code: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: code, me: "grace" });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: "ada",
        hz: 30,
      });
    })
  );
```

## A room is where a program is connected

A **room** is where a program meets other peers. A program joins one while its game runs, and stays in it across matches. It may hold several at once, such as a party and a match. A room says who is in it, and carries a **channel** for each thing that speaks in it: a session plays on one, the next match on another, and what is said on one never reaches another. A room outlives the sessions played in it.

Between machines, a **relay** holds the room. Each peer opens a WebSocket to it, and the relay forwards what one sends to the others. It runs no game. Between the tabs of one browser, a `BroadcastChannel` holds it, and in a test, a hub in memory. [Rooms](../guides/rooms.md) shows how a program uses a room, and [relays and wires](../guides/transports-and-relays.md) shows how it connects.

## A session says who orders its actions

Each peer plays through a **session**, which makes its app, steps it, and shares its action log with the other peers. Someone says which actions go on each tick, and a session says who:

- **Every peer**, with `Session.make`. Each peer sends every other peer what its player issued for each tick, and runs a tick with every peer's actions. It suits 2 to 8 peers and a fighting game, where each move counts on the tick it was made.
- **One of them, its host**, with `Session.host`, or with `Session.alone` and then `open`. Every other peer joins with `Session.join`, and sends the host alone what its player issued. The host puts each action on a tick, runs the tick, and sends every peer what the tick held, a **turn**. It suits a match of many and a server. A host with no player of its own, `plays: false`, under Node, is a dedicated server.

[Choose who orders](#choose-who-orders) says when to pick which.

## Lockstep waits for every peer

A session every peer orders runs a tick only once it has every peer's message for that tick, in **lockstep**. Its `ahead` is 0. A player's own action goes into their message for the tick `delay` ticks ahead, 2 by default in lockstep, so the message has time to reach the other peers before they need it. Every peer applies the action on that tick, the peer that issued it included.

- A tick's actions are applied peer by peer, in the order of the peers' names, and each peer's actions in the order it issued them. The order the messages arrived in doesn't matter. When two players take the same coin on the same tick, every peer resolves it the same way: one player gets the coin, and the other is refused with the same `Action.Rejected`.
- A peer that hasn't heard from another waits. A network slower than `delay` slows the game to the network's pace.

## Rollback predicts and rewinds

A session with **rollback** doesn't wait. Its `ahead` is 8 ticks by default. It runs each tick at once, and predicts that the peers it hasn't heard from did nothing, which is true for most ticks. When a message arrives for a tick that already ran, and the message holds actions, the session rewinds to before that tick and resimulates with what it now knows.

Each player sees their own move on the next tick, whatever the network's latency. The cost is a rewind each time a prediction was wrong.

- Every peer ends on the same game. Each applies every action on the tick it is stamped with, whenever it heard of the action. Its log replays into a single-player game that never rewound.
- A peer that runs ahead may see a move accepted that is later refused. When two players take the same coin on the same tick, each sees themselves take it until the other's message arrives. Then both agree that the player whose name sorts first takes it. The other's take is refused, in the log and in the world.

Lockstep is rollback that never runs ahead: `Session.make`'s `ahead` says how far a session predicts.

A peer of a host runs ahead too. It runs up to `ahead` ticks past the turns its host sent, 8 by default, with what its own player issued for them, so its player sees each of its moves on the next tick. It names to its host the tick it applied each action on, and the host puts the action there. A turn that holds another player's move sends the peer back to before that tick. A peer that joins with `ahead: 0` runs only its host's turns, and sees its own move once it has been to the host and back.

## Who plays is part of what a host orders

In a game a host orders, a peer joins, leaves or vanishes on a tick, the same one on every peer. For a game that handles them, the host issues `Session.Joined` from a peer on the tick it comes in on, and `Session.Left` from one that goes: once it has left with `leave`, or with `vanished: true` once it got nowhere for the host's `awayFor`. The game's own handlers give a player its things on `Session.Joined` and take them away on `Session.Left`, on every peer alike.

The host's `admit`, a function of the game's own, decides on each peer that asks to come in, beside the ticks: it lets the peer in, or refuses it. A refused peer leaves nothing in the game or its recordings. A game begun from a save hears `Session.Resumed` on its first tick, since none of the players the save holds is in it yet.

## A peer that joins is sent a save

The host takes a save of its game after the tick that holds a peer's `Session.Joined`. It sends the save to that peer in pieces, then every turn after it. The peer makes its app from the save and plays on from there, in the game as it is then.

- A peer that crashed comes back the same way, under its name. The host issues `Session.Left` from it, vanished, then `Session.Joined`.
- A peer that only watches, with `watch: true`, is sent the save and the turns too, and is in the game for nobody. What its app issues is applied nowhere.

## A game that may go online is a session from its first tick

`Session.alone` begins a game a host orders with one peer and no room, and its player plays it alone. `open` opens it on a room, and the game goes on: the same app, with the same world. That one peer is then the host of a game others join, and `shut` makes the game a game of one again. A tick played alone costs about what a tick of an app costs: on the machine it was measured on, 35.5 µs a tick alone against 34.5 µs under `App.make`, for a game of 1,000 entities. `Driver.run(game)` stays for a game never played with others.

## The lobby is state of the game

Players gather between matches in a **lobby**: the game's settings, what each player picked, and who is ready. `Lobby.plugin` makes it a plugin of the game, and all it holds is in the game's world, changed by actions. So a save, a recording and a peer that joins have it as they have any state. A match is a change of state, `Lobby.Phase` from `"gathering"` to `"playing"`. Its end and the next match are two more, in the same session.

Who is in the lobby is who is in the game: the lobby hears each peer come and go through `Session.Joined` and `Session.Left`. A match begins once each player is ready for the same settings, when that many may play, or once one of them begins it with whoever is there, on the same tick on every peer. Each player gives a part of the match's randomness, which the lobby mixes. The last to give one has seen the others', and the host can give any part in any player's name. [Lobbies](../guides/lobbies.md) shows how.

What a lobby holds, the sessions check as they check any game: a peer whose world differs stops on the first tick it is sure of.

## Finding peers is outside the kit

A peer needs to know where a game is: a relay, a room, and the host's name and channel there. A matchmaker, a list of servers, or a code a friend reads out hands that back, and the kit's part begins with `Room.join`. The kit has no matchmaker and no list of servers. The short case, among friends, is a [room read from the address of the page](../guides/flows.md#a-room-from-the-address-of-the-page). [Flows](../guides/flows.md) shows each common flow in a few lines.

## Choose who orders

The two kinds of session cost different things:

|  | Every peer orders | A host orders |
| --- | --- | --- |
| Who waits | Every tick waits for every peer's message | No peer waits for another, and the host waits for nobody |
| A player's own move | Shows on the next tick, with rollback | Shows on the next tick, as the peer runs ahead of the turns |
| Another player's move | Comes straight from that peer | Goes through the host, a trip there and back |
| Who plays | Fixed when the session is made | Peers join, leave, vanish, come back and watch |
| A peer whose tab closed | Stalls every peer, then ends the game for all after `awayFor` | Is let go after the host's `awayFor`, and the others play on |
| Deliveries a tick | A message from each peer to each other: 56 among 8 peers, 2,256 among 48 | A turn from the host to each peer, and what each peer's player issued to the host |
| Who is trusted | Nobody more than another | The host, which orders the actions and says who issued each |
| A lobby | Has no member, so the players gather in a game a host orders first | Is a plugin of the game |
| When the host leaves | There is none | The game ends for every peer |

Choose every peer for 2 to 8 players who play a match from its start to its end, such as a fighting game or a duel. Choose a host for a match of many, a party that friends join and leave, a server, and any game a player joins while it runs or watches.

No peer joins a session every peer orders. Every peer would have to agree on the tick it comes in on, and a peer that vanished would still stall the rest. A host settles both, since what it orders is the tick.

A session every peer orders needs every peer on every tick:

- The peers are fixed when the session is made. A peer can [leave](#a-peer-can-leave), but one that stops without leaving, such as one whose tab closed, is waited for, and after `awayFor` the game ends for every peer.
- Every message must arrive. A lost message leaves a tick that no peer can confirm, and the game stops for everyone. A room sends again what a dropped socket lost, as [relays and wires](../guides/transports-and-relays.md#connect-machines-through-a-relay) shows.
- A session can't rest. The other peers wait for its message on every tick, so it ticks at its `hz` even when nothing moves. `ticks: "whenNeeded"` is for single-player games.
- A page pauses while it is hidden, so the others wait for a peer whose player shows another tab, unless the page [keeps playing in a background tab](../guides/sessions.md#keep-playing-in-a-background-tab).

## Sessions take over the app

A session makes its app and steps it, so nothing can advance one machine's game alone. `session.app` has no `tick` and no `dispatch`. What enters the app from outside goes to the session instead: `session.app.enqueue`, what the input stage reads of the devices, and a UI button all feed what this peer sends. Your game issues input the same way with one player or several.

Actions the simulation issues itself with `Actions`, such as a bot's move, aren't sent. Every peer's simulation issues them on its own.

Each peer's log is an ordinary log, which [`Replay.verify`](../guides/replays.md) plays back as a single-player game. In a game every peer orders, the logs are identical entry for entry. A peer that joined a host records from the save it was sent: its host's turns up to `confirmed`, and its own guesses past it.

A session holds no socket. A channel of a room carries its messages.

## Only a relay vouches for who issued an action

A handler receives the peer that issued an action, `{ from }`, beside the payload. In a game every peer orders, the session stamps `from` from the message the action arrived in, so a move can't claim to be another peer's.

`from` is the sender the message names, and only a relay vouches for it, by holding each peer to the name it connected under. Through a `BroadcastChannel`, or a wire of your own, a peer can send a message in another peer's name. The peers that accepted the message and the impersonated peer then hold different games, and stop as drifted peers. Impersonation is detected, not prevented.

In a game a host orders, the host stamps `from` on each peer's action from the sender the relay vouched for, and every other peer reads `from` on the host's turn. So every peer takes the host's word: a host can put an action on a turn in any player's name.

## Peers that drift apart stop

Each peer's first message says what the peer was made with: what its game simulates, its `alike`, its `hz`, the names of every peer, and the tick it begins at. The seed is not among them. Peers made otherwise stop with `Drift.Unlike` before any of them runs a tick it is sure of.

After that, peers exchange the world's hash at their hash checks. When every peer has reported its hash for a tick and the hashes differ, every session stops with `Drift.Drifted`. The report gives the tick, each peer's hash, and the last tick they agreed on. A different seed is found this way, and so is a system that reads the clock, `Math.random` or the order of a `Set`, at the first hash check after it changes the world. [Determinism](determinism.md) lists what a game must do to stay in sync.

Only the world's hash is compared. It covers the actions queued and the events waiting. A difference it doesn't cover is found only once it reaches the world, and the report names that tick, not the tick the difference started on. Such differences are how far a system has read, a system's own variables, and state held in a service.

In a game a host orders, a peer whose game, `hz` or `alike` differs from its host's fails its `Session.join` with `Drift.Unlike`. A peer whose world's hash differs from its host's at a tick it is sure of stops with `Drift.Drifted`, alone. The host never drifts.

## A peer can leave

A peer **leaves** with `leave`. In a game every peer orders, its last message says that it is its last, and carries what its player issued since the one before. So the game's own action for leaving applies on that tick on every peer, with the peer that left as `from`. Once a peer has every message of the one that left, no later tick waits for it, and the others play on without it.

In a game a host orders, the host puts what the peer issued last on the turns, then, for a game that handles it, `Session.Left` from it, with `vanished: false`. When the host itself leaves, the game ends for every peer: nobody takes its place. [Sessions](../guides/sessions.md#leave-a-game) shows how.

## What the kit does not do

- **Every peer simulates the whole world.** An arcade match of 64 players is within reach. A world the size of a Minecraft server's is not.
- **Nothing is hidden from a peer.** No peer can break a rule, since every peer checks every action. A peer can read what its player should not see, such as where the others stand behind a wall.
- **The flow of a large shooter, not its netcode.** Such games send state from a server that holds the one true game. The kit plays the party, the queue, the match and the way back, and every peer simulates the match.
- **Friends, invites and voice.** They belong to a platform.

These are not in the kit yet. Each is an open issue:

- A host that keeps its game's saves, and a store that keeps them in a folder under Node (#754). Today the program that runs the host takes a save between two ticks.
- A host that runs an effect between two ticks (#755).
- A host with no player that sets its game up (#757).
- A page's UI that holds a room for as long as a run lasts (#758).
- A session set aside that goes on ticking (#756).
- A host that bounds how fast one peer makes it work and send (#746).
- A session that moves to another host when its host leaves (#733).
- A relay that orders a session, with no host on the way (#734).
- A matchmaker and a list of servers a game installs (#735).
- A game of turns played over days (#736).
- A world too large for every peer to simulate (#737).
- A server that holds the one true game, and sends each peer what it may see (#738).

## Read more

- [Flows](../guides/flows.md), [rooms](../guides/rooms.md), [sessions](../guides/sessions.md), [lobbies](../guides/lobbies.md), [relays and wires](../guides/transports-and-relays.md), and [detecting drift](../guides/detecting-drift.md).
- [`examples/party`](../../../../../examples/party): a page that plays alone from its first frame, opens its game to friends by a code, and plays the matches a stub matchmaker finds. [`examples/server`](../../../../../examples/server): a dedicated server under Node.
- [`@arcadekit/net`](/reference/net): [`Session`](/reference/net/Session), [`Room`](/reference/net/Room), [`Lobby`](/reference/net/Lobby) and [`Relay`](/reference/net/Relay) in the API reference.
