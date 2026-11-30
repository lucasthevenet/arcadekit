---
"arcadekit": minor
---

`Random.make(seed)` makes a seeded generator of the game's own, apart from the world's, from the main entry: terrain made from a seed the world stores comes out the same each time, and drawing from it leaves the world's sequence where it was. It is the storage core's `Rng`, with `range`, `chance` and a `state` to save.
