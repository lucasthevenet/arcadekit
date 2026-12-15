import assert from "node:assert/strict"
import test from "node:test"
import { DatabaseSync } from "node:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { Effect, Fiber, Latch, Schema } from "effect"
import { Game } from "arcadekit"
import { Outbox, SQLite } from "arcadekit/outbox"
import { contract, crossing, harbor, parcel } from "../examples/outbox.ts"

const item = parcel(crossing, 100)
test("confirmation stores a complete result, with immutable idempotency across replays", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { game, queue } = harbor(Outbox.memory())
    const race = yield* Game.open(game, { runId: crossing })
    for (let i = 0; i < 99; i++) yield* race.step()
    assert.equal(yield* queue.read(crossing), undefined)
    yield* race.step()
    const row = yield* queue.awaitStored(crossing).pipe(Effect.timeout("2 seconds"))
    assert.equal(row.status, "pending")
    assert.deepEqual(row.result, item.result)
    assert.deepEqual(row.message, item.message)
    assert.equal(yield* queue.commit(item), "duplicate")
    assert.equal((yield* Effect.flip(queue.commit(parcel(crossing, 101)))).reason, "conflict")
    assert.equal((yield* queue.deliver(() => Effect.void))._tag, "Delivered")
    assert.equal(yield* queue.commit(item), "duplicate")
    assert.equal((yield* queue.deliver(() => Effect.die("duplicate")))._tag, "Idle")
  }))))

test("exponential delay caps, dead letters and explicit redrive", () => Effect.runPromise(Effect.gen(function*() {
  let time = 0
  const q = Outbox.make(Outbox.memory(), { ...contract, name: "jobs", now: Effect.sync(() => time),
    retryMs: 10, maxRetryMs: 15, maxAttempts: 3 })
  const offline = q.deliver(() => Effect.fail("offline"))
  yield* q.commit(item)
  assert.equal((yield* offline)._tag, "Retry")
  assert.equal((yield* offline)._tag, "Idle")
  time = 10
  assert.equal((yield* offline)._tag, "Retry")
  assert.equal((yield* q.read(crossing))?.due, 25)
  time = 25
  assert.equal((yield* offline)._tag, "Dead")
  assert.equal((yield* offline)._tag, "Idle")
  assert.equal(yield* q.redrive(crossing), true)
  assert.equal(yield* q.redrive(crossing), false)
  assert.equal((yield* q.deliver(() => Effect.void))._tag, "Delivered")
  assert.equal((yield* q.read(crossing))?.attempts, 1)
})))

test("two consumers cannot hold the same lease, and a stale reply cannot overwrite an acknowledgement", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    let time = 0
    const db = new DatabaseSync(":memory:")
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
    const { queue } = harbor(SQLite.make(db), Effect.sync(() => time))
    yield* queue.commit(item)
    const started = Latch.makeUnsafe(), late = Latch.makeUnsafe()
    const waiting = yield* Effect.forkScoped(queue.deliver(() => Effect.gen(function*() {
      yield* started.open
      yield* late.await
      return yield* Effect.fail("lost")
    })))
    yield* started.await
    assert.equal((yield* queue.deliver(() => Effect.void))._tag, "Idle")
    time = 1200
    assert.equal((yield* queue.deliver(() => Effect.void))._tag, "Delivered")
    yield* late.open
    assert.equal((yield* Fiber.join(waiting))._tag, "Superseded")
    const row = yield* queue.read(crossing)
    assert.equal(row?.status, "delivered")
    assert.equal(row?.attempts, 2)
  }))))

test("a database failure rolls back the entire result and delivery row", async () => {
  const db = new DatabaseSync(":memory:")
  try {
    const { queue } = harbor(SQLite.make(db))
    db.exec(`CREATE TRIGGER crash AFTER INSERT ON arcadekit_outbox BEGIN SELECT RAISE(ABORT, 'failed'); END`)
    const failed = await Effect.runPromise(Effect.flip(queue.commit(item)))
    assert.equal(failed.reason, "storage")
    assert.equal(await Effect.runPromise(queue.read(crossing)), undefined)
    db.exec("DROP TRIGGER crash")
    assert.equal(await Effect.runPromise(queue.commit(item)), "inserted")
  } finally { db.close() }
})

test("process death after receiver commit reclaims the same key without a second award", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadekit-outbox-"))
  const path = join(dir, "crash.sqlite")
  try {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { DatabaseSync } from "node:sqlite"
      import { Effect } from "effect"
      import { SQLite } from "arcadekit/outbox"
      import { harbor, parcel, crossing } from "./examples/outbox.ts"
      const { queue, ledger } = harbor(SQLite.make(new DatabaseSync(process.argv[1])), Effect.succeed(0))
      await Effect.runPromise(Effect.gen(function*() {
        yield* queue.commit(parcel(crossing, 100))
        yield* queue.deliver(entry => Effect.gen(function*() {
          yield* ledger.commit(entry)
          process.exit(17)
        }))
      }))
    `, path], { encoding: "utf8", timeout: 10000 })
    assert.equal(child.status, 17, child.stderr)
    const db = new DatabaseSync(path)
    try {
      const { queue, ledger } = harbor(SQLite.make(db), Effect.succeed(1201))
      assert.equal((await Effect.runPromise(queue.read(crossing)))?.status, "leased")
      let answer = ""
      const outcome = await Effect.runPromise(queue.deliver(entry => Effect.gen(function*() {
        answer = yield* ledger.commit(entry)
      })))
      assert.equal(outcome._tag, "Delivered")
      assert.equal(answer, "duplicate")
      assert.equal((await Effect.runPromise(queue.read(crossing)))?.attempts, 2)
      assert.equal(db.prepare("SELECT count(*) AS n FROM arcadekit_outbox WHERE queue = 'stamps'").get()?.["n"], 1)
    } finally { db.close() }
  } finally { rmSync(dir, { recursive: true }) }
})

test("typed encoding failures never create rows and a scoped drain delivers work", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const q = Outbox.make(Outbox.memory(), { ...contract, name: "checked", result: Schema.Int })
    const bad = yield* Effect.flip(q.commit({ ...item, result: 3.5 }))
    assert.equal(bad.reason, "invalid")
    assert.equal(yield* q.read(crossing), undefined)
    const done = Latch.makeUnsafe()
    yield* Effect.forkScoped(q.run(() => Effect.void, { pollMs: 2, observe(reply) {
      if (reply._tag === "Delivered") done.openUnsafe()
    } }))
    yield* q.commit({ ...item, result: 42 })
    yield* done.await.pipe(Effect.timeout("2 seconds"))
    assert.equal((yield* q.read(crossing))?.status, "delivered")
  }))))
