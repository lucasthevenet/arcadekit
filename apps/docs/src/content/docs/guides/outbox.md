---
title: "Durable results and delivery"
topics: [outbox]
---

Use an outbox when a confirmed result must survive a crash or a temporary network failure. In the [race simulation](/guides/testing/), `RaceLogic` emits `Finished` with the run ID and elapsed ticks. Store the time and queue the outgoing message in the same transaction.

```ts
import { Effect, Schema } from "effect"
import { Policy, Session } from "arcadekit"
import { Outbox, IndexedDB } from "arcadekit/outbox"

const start = Effect.gen(function*() {
  const store = yield* IndexedDB.make("cup-results")
  const box = Outbox.make(store, {
    name: "cup", version: 1, result: Schema.Int,
    message: Schema.Struct({ run: Schema.String, ticks: Schema.Int })
  })
  const award = Policy.onConfirmed(Race, Finished).make(({ message: { runId, ticks } }) =>
    Effect.as(box.commit({ key: runId, result: ticks, message: { run: runId, ticks } }), [])
  )
  const session = yield* Session.run(Session.local(RaceLogic, { props: { runId: "cup/42" } }), { policies: [award] })
  return { session, box }
})
```

`Finished` carries everything the policy needs, because a policy sees the message and not the scene. In a tree, pass the policies to `Browser.run`. Keep the store and the session in one Effect scope. On an authority server use `SQLite.make(db)` with a caller-owned synchronous SQLite connection, for example Node's `DatabaseSync`. `Outbox.memory()` is for isolated tests. Storage backends commit the business result and pending message together under the queue name and a stable business key. Repeating identical data returns `"duplicate"`. Reuse with different data fails with `reason: "conflict"`. Use a dedicated database for IndexedDB.

**Durability starts at storage commit.** A policy runs beside the ticks, after the message is confirmed. Simulation confirmation alone cannot establish that the result reached disk. Before acknowledging an award, wait for `box.awaitStored(key)` with a timeout and watch for a failed tick. A policy that fails, such as one whose commit conflicts, fails the next tick of its session. A crash before this point requires resubmitting or rederiving the authoritative result. Calling `box.commit(entry)` directly also waits for the transaction. Retain delivered rows for the entire deduplication window.

Run `box.run(send)` in a supervised delivery scope or call `box.deliver(send)` for one due item. Pass the key to the receiver and enforce uniqueness there. An interruption or lost acknowledgement can cause another attempt after `leaseMs`. A later claim invalidates the old acknowledgement. Typed delivery failures back off exponentially from `retryMs` to `maxRetryMs`. After `maxAttempts` the row becomes dead until `box.redrive(key)`. Handle storage errors and defects separately from typed delivery failures. This gives at-least-once attempts with idempotent effects when the receiver enforces the key.

`pnpm test` exercises SQLite rollback, process death and stale leases. `pnpm run test:outbox` tests IndexedDB across browser reloads. `pnpm run bench:outbox` measures in-memory SQLite transactions.
