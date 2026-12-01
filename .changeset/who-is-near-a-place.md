---
"arcadekit": minor
---

`arcadekit/Spatial` is a new entry, for who is near a place among many entities. `Spatial.make({ cell })` makes an index of square cells, `Spatial.rebuild(index, view, "x", "z")` puts each entity of a query in its cell by two number fields of the query's first term, and `Spatial.within(index, x, y, radius, found)` writes the rows whose entity is within the radius to `found` and returns how many, in an order that depends only on where the entities are and on their ids. A row's entity and place are `index.entities[row]`, `index.x[row]` and `index.y[row]`. A query allocates nothing when it is given the same array each time. Keep the index in a `Field.transient` field of a singleton and rebuild it in each tick. Nothing breaks.
