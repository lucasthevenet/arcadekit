---
"@arcadekit/net": minor
---

A peer of a game a host orders sees its own moves on the next tick, as with one player. `Session.join` runs up to `ahead` ticks past the first turn of its host's it is missing, 8 by default, with what its own player issued for them, and names to its host the tick it applied each action on. The host puts each on that tick while it is still to come, in the order the peer issued them, on the tick a second ahead when the peer named one further, and on the next tick it runs when that tick has passed. The peer leads its host by as many ticks as its words take to arrive and one more, by what the host tells it of how early they come, once in each quarter of a second in which the peer said anything: four times a second while its player acts on every tick, once a second while it does nothing. A turn that holds other actions than the peer ran that tick with, another player's move most often, sends it back to before that tick, and it runs the ticks since again, through the rollback a session every peer orders uses. Its `confirmed` is the first tick it may not be sure of, and it compares its hashes with its host's up to there alone, so a guess its host's turn undoes never stops it with `Drift.Drifted`. Its `stats.kept`, `rewinds` and `resimulated` count its moments and its goings back: it keeps `ahead` moments at most, and goes back no further, whatever order the turns come in. Once its `leave` says true, it stands just after the last tick it ran as its host did, and the ticks it guessed past it are gone. Its recordings hold its host's turns up to `confirmed` and its own guesses past it, and play back with `Replay.verify`. `ahead: 0` is the peer as it was: it runs only the turns its host sent.

```ts
const player = Effect.gen(function* () {
  return yield* Session.join(Arena, room, {
    channel: "arena",
    host: "server",
    hz: 30,
    ahead: 8,
  });
});
```

In the tests, over a hub that steps once a tick, a peer alone whose words took 1 to 4 ticks each way found its lead within half a second, and put each of 600 actions on the tick it named without going back once. With `ahead` 8 that held while its words and its host's turns took 8 ticks or less there and back, from the tick each was sent on to the tick the other end read it, 267 ms at 30 ticks a second, however the trip split between the two ways; at 9 every action came too late, and the peer went back once for each. The slowest trip counts, not the average: over a hub that held each frame 1 to 6 ticks at random, 487 to 509 of 600 actions came too late. When its words began to take twice as long, its actions were on the ticks it named again 12 ticks later, and when they took half as long again, its lead was back down 1.5 seconds later.

What a game pays: a peer that runs ahead captures its game before each tick it runs without its host's turn, and runs ticks again each time it goes back. In `bench/net.ts`, in a match of 48 with 100 movers, each player acting on one tick in ten, a peer went back on every tick, since a turn nearly always held another player's move. It ran 5 ticks again each time while its frames took 3 ticks each way, and 8, all it may, while they took 5 or 9. Its tick took 195 to 275 µs, against 45 to 63 µs with `ahead: 0`, on the machine it was measured on. Join with `ahead: 0` a game a save can't capture, whose tick otherwise fails with `Save.Refused`; a game that reads what a save doesn't hold, which runs again otherwise and drifts, as `Session.syncTest` finds; and a game whose tick costs too much to run several times a frame.

What a peer and its host say changed with it: `Message.Played` has an optional `at`, the tick the peer was at, and each of its actions an optional `ago`, how many ticks before `at` it was applied, which cost nothing when absent: a few bytes for `at`, and about 3 for an `ago` of a few ticks. The host says how early a peer's words come with `Message.Pace`, of 12 to 15 bytes, which `Message.encodePace` and `decodePace` write and read. A relay forwards them as it did, and nothing that was released breaks.
