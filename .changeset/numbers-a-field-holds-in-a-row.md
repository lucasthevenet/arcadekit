---
"arcadekit": minor
---

`Field.array(Field.f64, n)` is a field of `n` numbers of one of the six number field types, such as a stage's ground of 101 by 101 heights, or a cooldown per weapon slot. The world keeps them in one typed array of their type, `n` numbers an entity, and saves, hashes and rewinds them as the bytes they are. A read hands out the world's own numbers to write in place: a singleton's value its array, `each` a view of the entity's row, and `eachChunk` the whole column. A query that names the component in `Query.writes` counts them written where it visits, and in `each` a read of the field counts as a write for a change query. `Singleton.Write` counts a singleton with an array field written when it is asked for, and so does `world.singleton(spec, { writes: true })` of the storage core. A read-only query and `Singleton.Read` type the numbers read-only. Assigning an array copies its numbers in, and one of another length throws, naming the field.

A hash check of a world of 1,000 entities with such a ground takes 52 µs, where the same ground in a `Field.ref` through a base64 codec takes 180 µs, and the world without it 14 µs. A snapshot of it is 117,750 bytes, where the base64 one is 144,955.

**Breaking**

- Snapshots are written in format 5, which writes a `Field.array`'s length after its kind. A version before this one refuses them with `"newer format"`. This one reads formats 1 to 5.
- `ComponentDef` has `lengths`, and the format's `Shape` and the target's `component` take them. `SnapshotComponent`'s fields have a `length` for an array field.
