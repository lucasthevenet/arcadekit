---
"arcadekit": minor
---

A tick now takes one record: who is in the match, a frame for each of them, and what the authority says. A slot and an id belong to one player for as long as they play.

**Players keep their slot.** `Player.all` lists everybody with their `id`, their `slot` and `here`. A slot is the lowest place that was free when the player joined, and it stays when somebody else leaves. Before, a game had to use the place in `Node.players`. When the first of two players left and a third joined, two cars ended in the same lane.

```ts
yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
  const { slot } = (yield* Player.all).find(({ id }) => id === player)!
  yield* cars.spawn({ player, lane: lanes[slot] })
}))
```

**A room uses each id once.** `host.admit()` without a name used to give the id of a player who left to the next one. It now counts up.

**The rules know whose link is down.** `here` is `false` for a player who holds a seat while no link speaks for them. It enters with the tick, so every machine and every replay sees it change in the same one. `story.drop(player)` and `story.back(player)` do the same in a test.

**A game says how it is played.** `Node.simulation` takes `players`, `rate` and `version`. A session refuses more players than `players`, a clock other than `rate`, and a peer whose game has another `version`. With a `version` a match needs no `signature`, so that option is now optional on `SessionHost.host`, on `SessionHost.join` and in what a `Session.Transport` returns.

**What the authority says is no longer in the frame of a player.** Edit your code where it uses one of these:

- `authority` is gone from the options of `SessionHost.host`, `SessionHost.join` and `Session.run`. Delete it.
- A frame has no `messages`. Send with `session.submit(message)` or with a policy, as before. A peer that puts messages into a frame loses its link.
- A recording has `players` in place of `roster`, `told` in the ticks where the authority said something, and no `authority`.
- `line.enroll(tick, players)` takes `{ id, here }` for each player, and `line.tell(tick, notes)` takes what the authority says.
- A commit on the wire lists the players only when somebody came, went, dropped or returned.

Checkpoints now use format 7, recordings format 12 and the wire version 12. Earlier saves, recordings and clients are refused.
