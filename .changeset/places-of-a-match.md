---
"arcadekit": minor
---

One screen plays at home and in a room, and several people at one machine can play online together.

```ts
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const playing = yield* Node.state<readonly Seat.Id[]>([Seat.first])
    const match = yield* Session.add("Match", Race, { at, playing: playing.get })
    yield* Seat.follow(Car, Hud, { in: match })
    return { match, sit: playing.set }
  })
}) {}

Session.here({ seed: 7, fill: 4 })
Session.room("harbor", { pass: { token } })
```

- **`Session.add(name, Game, { at, props, playing, frozen })`** takes the game itself. `at` is `Session.here(…)` or `Session.room(…)`, which are plain JSON. Only a match that may be in a room needs a `Session.Transport`.
- **`playing`** says which seats play, at home and in a room. It can change during the match. A seat that joins gets a new player, and the player of one that stops leaves.
- **`Session.watch(name, view, …)`** opens a match that the page sees only through a `Replica` view. With the projection it also runs at home, so a card game can be practised on the screen that hides the cards of others. `view` in the branch of a seat is that of its player, and `views` has all of them.
- **`host.link(connection, { players })`** gives a link its players, one for each seat that plays there, up to `players`. `host.serve` still ties a link to one player. A `Session.Transport` leaves out `member` for such a link.
- **`Session.run(Game, { people, fill, seed, resume, policies, record })`** runs a match without a page.
- The players at one machine use up their pause allowance together.

`Session.local`, `Session.online` and `Session.replica` still work.

What changed for a page and a host that exist:

- `match.players` is a list of `{ id, slot, here }`, and `match.mine` has the seats of this machine with their players.
- A link that was `rejected` is `refused`. So is a peer of another game or version, which was `lost`. `reason` is `full`, `denied`, `version`, `game`, `closed` or `checkpoint`, and `detail` is a sentence. A transport says it with `Session.Refused`.
- `player` of a `Replica.View` is `{ id, slot }`.
- `wire.input(match, tick, frames)` takes the frames of every player of a machine.
- The formats of the session and the replication protocol changed, so update clients and hosts together.
- A replicated match works without a `signature`. Before, its first view was refused.
