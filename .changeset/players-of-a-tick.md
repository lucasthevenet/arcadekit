---
"arcadekit": minor
---

A tick now takes one record: who is in the match, a frame for each of them, and what the authority says. A slot and an id belong to one player for as long as they play.

**Players keep their slot.** `Player.all` lists everybody with their `id`, their `slot` and `here`. A slot is the lowest place that was free when the player joined, and it stays when somebody else leaves. Before, a game had to use the place in `Node.players`. When the first of two players left and a third joined, two cars ended in the same lane.

```ts
const colours = Effect.map(Player.all, all => all.map(({ slot }) => palette[slot]))
```

**A room uses each id once.** The id of a player who left used to go to the next one. A room now counts up.

**The rules know whose link is down.** `here` is `false` for a player while no link speaks for them. It enters with the tick, so every machine and every replay sees it change in the same one. `story.drop(player)` and `story.back(player)` do the same in a test.

**A game says how it is played.** `Node.simulation` takes `players`, `rate` and `version`. A session refuses more players than `players`, a clock other than `rate`, and a peer whose game has another `version`. The `version` takes the place of the `signature`, which is gone.

**What the authority says is no longer in the frame of a player.** Edit your code where it uses one of these:

- `authority` is gone from the options of a host and of `Session.run`. Delete it.
- A frame has no `messages`. Send with a policy, with `room.tell(message)`, or with `session.submit(message)` in `Session.run`.
- A recording has `players` in place of `roster`, `told` in the ticks where the authority said something, and no `authority`.

Checkpoints now use format 10, recordings format 15 and the wire version 25. Earlier saves, recordings and clients are refused.
