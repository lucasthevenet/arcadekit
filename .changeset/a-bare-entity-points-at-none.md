---
"arcadekit": minor
---

A `Field.entity` that was given no entity points at none. A component spawned or added bare, filled in by another's `requires`, or given a value that leaves the field out holds -1 there, which is no entity's id, and `world.live` returns `undefined` for it. It held 0, the id of the first entity a world spawns, and `world.live` returned that entity while it was alive. A snapshot, a rewind and the hash keep the -1, and a migration's `mapField` gives it to `map` as it is.

**Breaking**

- A world that holds a bare entity field hashes and saves otherwise than it did, so a replay of it recorded before drifts from a game played now. A save written before holds 0 there, and loads as it was written.
- `ComponentDef.initial` of a component with a `json`, `ref` or `schema` field holds -1 in each of its entity fields, where it held 0.
