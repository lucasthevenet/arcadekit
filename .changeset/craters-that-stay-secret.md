---
"arcadekit": minor
"@arcadekit/jolt": minor
---

A game with `secrets: true` can dig in its land, and only players near a crater learn of it.

```ts
const land = yield* Land.add("Hills", hills, { known: Land.near(150) })
```

- `known` of `Land.add` names the players who may know what changed in a square of 32 by 32 cells. The others keep the ground that they saw there last. Without it, everybody knows every crater.
- The room sends tiles and meshes beside the match, the nearest first, and not more at once than the link of a page carries. A mesh of 0.9 MB no longer holds up the ticks.
- A page never takes a part that is on its way for empty ground. Until that is there, bodies stand still around it, rays and rules that ask about it wait for the room, and a node whose mesh is missing is not there yet.
- `Land.here(x, z)` says whether a page has the ground at a place. The `live` link has `loading: { got, of }` while something is on its way.
- A page that digs a crater ahead of the room gets only its name.

**Breaking:** peers speak wire version 22, so update pages and servers together. In a game with secrets, a signal with a mesh that a page does not have is not heard there.

See [the guide](https://arcadekit.dev/guides/land/#dig-in-a-game-with-secrets).
