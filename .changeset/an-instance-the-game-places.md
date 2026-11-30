---
"@arcadekit/three": minor
---

A kind of `Three.instances` or `Three.instancesFrom` can be placed by the game. Its `place` names the components it `reads`, as `Query.all` takes them, and a `write(matrices, colors, first, start, end, ...columns, entities)` that the system calls once per run of rows, with the mesh's buffers and the columns as `eachChunk` hands them out. `write` writes each instance's matrix, and its colour when the kind has `color`, so an enemy can face the hero, bob, grow as an elite and flash when struck, with no call and no allocation per entity. The system then reads no `Rotation`, `Scale` or `Color.Rgb` of the kind, and a kind with both `place` and `smooth: true` throws when it is made. `Three.Placement` and `Three.Reads` are its types. Nothing breaks: a kind without `place` draws as it did.
