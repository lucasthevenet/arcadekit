---
"arcadekit": minor
---

There is one multiplayer model. A room runs the whole game, and each page runs the same rules on the part that its players may know. `arcadekit/replication` was the second one, and it is gone.

| Gone | Now |
| --- | --- |
| `Replica.define` and `project` | `authority: "server"` in `Node.simulation` |
| `shared` and `owner` of a view | `known` of `Node.state`, and `Known.reveal` |
| `entity` of a view, and `Interest` | `Known.only(Sight2D.near)` in the node, and `Sight2D.eye` |
| `Session.replica` | `Session.add(name, Game, { at: Session.room(room) })` |

A world from `Level.world` can be hidden too. With `Known.only` in the section node, a page gets only the maps around its own player:

```ts
make: Effect.fn(function*({ id, map }) {
  yield* Known.only(Effect.flatMap(Frontier, world => world.near(id)))
  yield* Level.add(map, { Coin: (item, at) => Gold.add(item.id, { at }) })
})
```

**Breaking**

- The page has the rules of a game with `authority: "server"` now. Keep a rule that nobody may know in a service of the server, and ask for it in `Known.server`.
- A link has to be ordered and reliable. Views of a replica could get lost on their way, and what a room tells cannot. A transport of your own has to carry a `Uint8Array` as well as text.
- Peers speak wire version 22, so update pages and servers together.

[The upgrade guide](https://arcadekit.dev/guides/migration/#from-replicas-to-authority-server) lists each old name beside its replacement.
