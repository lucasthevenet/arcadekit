---
"arcadekit": minor
---

A game can say who may know something. The page of a player then shows only what this player may know, on one machine and in a room.

```ts
const cards = yield* Node.state([] as readonly number[], { known: Known.owner })
const count = yield* Known.reveal(Effect.map(cards.get, cards => cards.length))
yield* Node.connect(Input.pressed(Moves.Draw), () => Known.wait(cards.update(cards => [...cards, 7])))
```

- `known` of `Node.state`, `Node.timer` and `Node.announce` names who may know one thing. `Known.only` in `make` hides a node with all below it.
- `Known.everybody`, `nobody`, `owner`, `those` and `any` name players. `Sight2D` from `arcadekit/spatial` names those who are near or can see it.
- Reading what is hidden can fail with `Unknown`, and a rule compiles once it says what happens then: `Known.wait`, `Known.server` or `Effect.catchTag`.
- A group of nodes that hide has `known` for those this machine knows, and so has `Node.known(Class)`.
- `Known.reveal` tells a part of what is hidden, such as how many cards a hand has.
- A game that hides something says `authority: "server"` in `Node.simulation`. Its ids and its random draws come from a secret of the match.

[The guide](https://arcadekit.dev/guides/hidden-information/) hides a hand of cards and a monster.
