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
- **`Session.run(Game, { people, fill, seed, resume, policies, record })`** runs a match without a page.
- The players at one machine use up their pause allowance together.

`Session.local` and `Session.online` are gone, and `Session.replica` is `Replica.watch` of `arcadekit/replication`.

What changed for a page and a host that exist:

- `match.players` is a list of `{ id, slot, here }`, and `match.mine` has the seats of this machine with their players.
- A link that was `rejected` is `refused`. So is a peer of another game or version, which was `lost`. `reason` is `full`, `denied`, `version`, `game`, `closed` or `checkpoint`, and `detail` is a sentence. A transport says it with `Session.Refused`.
- The formats of the session changed, so update pages and servers together.
