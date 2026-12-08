---
"@arcadekit/net": minor
---

One peer can order a game, its host. `Session.host(game, room, { channel, hz })` begins the game alone, and every other peer comes into it with `Session.join(game, room, { channel, host, hz })`, at the host's first tick or its thousandth, the same way. Each other peer sends the host alone what its player issued, and the host puts it on the next tick it runs, runs the tick, and sends every peer what it held. No peer waits for another, and the host waits for nobody: a peer whose socket dropped catches up when it is back, four ticks on each tick of its driver, if it was away for less than the host's `awayFor` less a second and a trip there and back, or less two trips there and back as it comes in. Every tick a peer runs is final, and a peer whose hash differs from the host's stops with `Drift.Drifted`, alone. A session every peer orders, `Session.make(game, { me, others, hz })`, is as before.

```ts
const server = Effect.gen(function* () {
  return yield* Session.host(Arena, room, { channel: "arena", hz: 30 }).pipe(
    Seed.withSeed(seed)
  );
});
const player = Effect.gen(function* () {
  return yield* Session.join(Arena, room, {
    channel: "arena",
    host: "server",
    hz: 30,
  });
});
```

A game hears who comes and goes from two actions of the kit's own, which the host alone issues, and drops from any peer that sends one: `Session.Joined` from a peer on the tick it comes in, and `Session.Left` from it, with `vanished: false` after its last actions once it leaves with `leave`, and with `vanished: true` once it got nowhere for the host's `awayFor`, saying nothing, or loading its save or the turns no further, or came in again under its name after a crash. A host with `plays: false`, a server, is in the game for nobody, and a peer that joins with `watch: true` is sent every tick and puts nothing on one.

The host lets a peer in with `admit`, which runs beside its ticks, never in one, one at a time for a name and once a second at most however often the name asks. It may take its time, read the host's app, and ask a matchmaker: the peer asks again once a second with the same ask, and the host answers each that it is there. The host interrupts `admit` and forgets the ask once the peer has stopped asking for its `awayFor`, as a join that is interrupted stops at once, and the name is free on the tick after that `admit` has ended: one the game made uninterruptible and that never returns holds its name for good. It answers a copy of an ask as it answered the ask, without running `admit` again, says that answer again unasked to a peer back on its channel after its socket dropped that isn't in its game, and lets one ask in once. An `admit` that dies refuses the peer with no reason, and the host logs the defect. `Session.entry({ hello, refusal })` describes what a peer says as it asks and what the host may refuse it with, and `Session.join` then fails with `Session.JoinRefused`, which carries the refusal. A refused peer leaves nothing in the game or in its recordings. `Session.join` fails with `Drift.Unlike` too, saying what differs, when the host's game, `hz` or `alike` is another, or when the peer it asked isn't the host; with `Session.AwayTooLong` when the host says nothing for its `awayFor`; with `Session.Dropped` when the host let it in and let it go before its save came; and with `Save.LoadRefused`.

A peer that comes in is sent a save of the game from after the tick of its `Session.Joined`, in pieces of a frame each, no more than 16 frames ahead of what it has, then every turn after it. Its recordings begin from that save and play back with `Replay.verify`. One save serves every peer that came in on a tick, and the host's `stats.saves` counts those it keeps. Taking it costs the host that tick: on the machine it was measured on, under Bun, the host's longest tick while a peer came in was 1 to 4 ms for a save of 304 KB, 6 to 7 ms for 3.2 MB and 12 to 16 ms for 6.4 MB. Through the example relay on that machine, a peer was in with a save of 304 KB in 49 to 82 ms, and of 3.2 MB in 208 to 310 ms. 48 peers with names as long as a relay lets them be, asking within one second over a hub that holds frames up to 6 steps, were all in by the 41st tick.

A peer that leaves runs its ticks until the host has taken all it issued, and its `leave` succeeds with true once it has run its own `Session.Left`, not vanished. `leave` false means the peer did not hear the host do it within `awayFor`: the host may still have. A peer the host forgot, which speaks again, is told so once a second at most: its tick fails with `Session.Dropped`, or its `leave` succeeds with false at once, and it may join again as a newcomer. The host's `leave` ends the game for every peer, and nobody takes its place: there is no host migration.

Every frame of a game a host orders fits what a relay takes, 61,440 bytes. A turn carries up to 61,374 bytes of actions, each reckoned as it takes on a turn of its own, a share for each peer with something waiting, and leaves the rest for the next turns, each peer's in the order it issued it. A peer dies on an action too large for any turn, `Session.join` on a hello of more than about 61,400 bytes in its JSON form, less what the game's `alike` takes, and the host's tick on a refusal of more than 61,419, once it has answered the other asks it decided on and refused that peer with no reason. `Session.host` and `Session.join` die on an `alike` of more than about 61,400 bytes, less what the host's name takes. The host keeps the turns a peer may not have for (⌈P / 16⌉ + 1) × `awayFor` at most, P the pieces of its save, and sends one peer a window of its save again once a second at most. Its channel's name takes 1,024 bytes at most: `Session.host` and `Session.join` die on a longer one. A peer sends its host up to 16 frames, 983,040 bytes, of what its player issued that it hasn't found on a turn, and more as it finds them, and the host holds that much of what one peer sent, in whatever order it arrives. It sends what it hasn't found again when its host comes back, and when its host's turns have carried none of it for a second. Its `stats.unheard` counts what it hasn't found, and one that grows says the game issues more than the turns carry.

What is new beside it:

- `channel.send(bytes, { to })` says something to one peer of the channel alone, and `Message.Envelope` has `to`. `Relay.forward` and `Hub` pass such an envelope to that member alone, and a room that every frame reaches, such as the tabs' `BroadcastChannel`, drops it on arrival at every other.
- A channel answers a peer that came to it, or that is new to the room, to that peer alone.
- `Message.Played`, `Turn`, `Ask`, `Refused`, `Piece`, `Have` and `Gone` are what a host and its peers say, each with its `encode` and `decode`. An `Ask` carries its `hello` as its JSON text, in bytes, and the host tells what a peer says by its fingerprint, so a copy of an ask costs it one decode, of all but the hello, and a lookup: 64 names each asking 33 times a tick, with a hello of a few bytes, took the host 2.3 to 2.8 ms a tick, against 49 to 52 ms when it tried each decoder in turn and read every hello. Hellos of 60 KB each still took it 48 ms a tick, for their bytes alone. A `Piece` says its save's tick, and a peer that comes in keeps none of the host's turns before a piece tells it, then those from that tick on; the `Have` that says it has every piece says the first tick it is missing the turn for, and the host sends it its turns from there. A `Gone` that answers an ask, or how much of its save a peer has, carries that ask's `id`, so a peer that asked again since doesn't take it for its own. A host says what it was made with, `Made`, to a peer that asks while it decides on it. `Message.Made` is a schema, with `host`, and `Message.encodeMade` and `decodeMade` write and read it.
- `Session.AwayTooLong`'s message says the peers it names stayed away, which holds for a peer that never came as for one that went.

What breaks:

- An envelope's bytes are laid out otherwise, so a relay deployed with an earlier `@arcadekit/net` refuses what a room of this one sends. Deploy the game's relay again with this release.
- A room made by hand that wraps another passes `send`'s options on to the channel it wraps, or what a peer says to its host alone reaches every peer, which drops it.
- `Session.Connected` has no `receive`, `outgoing` or `resend`: a connection says what its session says itself.
- `Drift.make` takes the `peers` it compares hashes with and the tick it `start`s at, which `Message.Made` no longer has to carry: its `peers` and `start` are optional, and absent for a game a host orders.
