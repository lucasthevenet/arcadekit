---
"arcadekit": minor
---

`Transform3d.Position` and `Transform2d.Position` hold 64-bit floats, the numbers JavaScript itself computes in, so storing a position rounds nothing. A step of 0.00001 moves an entity standing at x = 1000, where a 32-bit column rounded the step away, and a foot set at y = 0.7 stays on the ground instead of a hair under it. `Rotation`, `Scale` and `Teleports` are unchanged, 32-bit floats and a count, the numbers a model is drawn with. The hash, a save, a capture and a rewind keep every bit of a position.

**Breaking**

- A world with either `Position` hashes and saves otherwise than it did, so a replay recorded before drifts from a game played now, and the peers of a session must run one version.
- A save written by a release whose positions were 32-bit is refused with `"component changed"`, which names both kinds: `table { x: f32, y: f32, z: f32 }`, then `table { x: f64, y: f64, z: f64 }`. A migration loads one. A step that calls `save.mapField(Transform3d.Position, "x", (x: number) => x)` for each field widens its columns, and every number comes back as it was written.
- A `Position` takes 24 bytes an entity where it took 12, and 16 where it took 8. Hashing one that a tick moved costs about 8.5 ns an entity more, 3.3 to 11.8 over 100,000 entities, because the hash folds a 64-bit number as two words one after the other where a 32-bit field is one word. A capture of the same costs about 0.9 ns an entity more, for twice the bytes copied.
- `Transform3d.smooth` and `Transform2d.smooth` blend in 32-bit floats, as an instance's matrix holds them, so a position far from the origin comes back from `smooth` rounded to 32 bits. Read the column where a rule needs the place the tick computed.

"Transforms" says what a position holds and how a save from before is loaded, and "Between two ticks" what the store rounds. The benchmark has two variants more, `hashPlaced` and `capturePlaced`.
