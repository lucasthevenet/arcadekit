import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { Effect } from "effect"
import { SQLite } from "arcadekit/outbox"
import { harbor, parcel } from "../packages/arcadekit/test/fixtures/outbox/outbox.ts"
const db = new DatabaseSync(":memory:")
try {
  const { queue } = harbor(SQLite.make(db))
  await Effect.runPromise(Effect.gen(function*() {
    const start = performance.now()
    for (let i = 0; i < 1000; i++) yield* queue.commit(parcel("id-" + i, i))
    const committed = performance.now()
    for (let i = 0; i < 1000; i++) assert.equal((yield* queue.deliver(() => Effect.void))._tag, "Delivered")
    assert.equal((yield* queue.deliver(() => Effect.void))._tag, "Idle")
    console.log({ sqlite: "memory", rows: 1000, commitMs: committed - start, deliverMs: performance.now() - committed })
  }))
} finally { db.close() }
