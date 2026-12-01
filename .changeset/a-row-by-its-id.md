---
"arcadekit": minor
---

A view hands out its entities by row, with a row by id. `view.rows()` returns a `ViewRows`: `count`, `entities[row]`, `rowOf(entity)`, which is -1 for an entity that isn't one of them, and `columns(component)`, a term's columns indexed by row. A system that touches a few entities of many, such as a shot that hits the enemies a spatial index found, reads and writes them with no object made, where `world.get` and `world.set` make one per call.

The rows are those of the one table that holds the view's entities, and `rows()` throws when they are in more than one, for a change query, and for a query that names a sparse component. They hold until the world's entities change, when the system's commands are applied, and reading them after that throws. Like `eachChunk`, `rows()` counts every row of a term the query writes as written for a change query that watches it, and in an action's handler it saves the columns it hands out, so that a refusal puts them back.
