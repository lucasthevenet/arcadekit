---
"arcadekit": minor
---

An event that happens hundreds of times a tick, such as a hit in a horde, can be kept in columns. `Event.columns(name, { x: Field.f64, amount: Field.f64, kind: Field.u8 })` defines one of up to eight number fields. `(yield* Event.Emitter(Damaged)).push(x, amount, kind)` queues an event with no object, and `(yield* Event.Reader(Damaged)).read()` returns a batch, `{ count, columns }`, which the reader's next read fills again. Its events are read as any event's are, each once by each system, in the tick, the frame and input stages and across a rewind or a rollback, and the world hashes the waiting ones as columns, with no schema. `Sound.on`, `ui.events`, `Event.encode` and `Event.decode` take it, and hand each event as an object of its fields. Nothing breaks: an event of objects does what it did.
