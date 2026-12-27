import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Exit, Option, Schema } from "effect"
import { IndexedDB, Save } from "arcadekit/save"

const v1 = Schema.Struct({ name: Schema.String, best: Schema.NumberFromString })
const v2 = Schema.Struct({ ...v1.fields, sound: Schema.Boolean })
const v3 = Schema.Struct({ name: Schema.String, bests: Schema.Struct({ courseA: Schema.NumberFromString }), sound: Schema.Boolean })
const legacy = Save.define("progress", { version: 1, schema: v1 })
const progress = Save.define("progress", {
  version: 3, schema: v3,
  migrations: [
    Save.migrate(1, 2, v1, old => ({ ...old, sound: true })),
    Save.migrate(2, 3, v2, ({ name, best, sound }) => ({ name, bests: { courseA: best }, sound }))
  ]
})
const slot = "runner"
const original = { name: "runner", best: 88 }
const upgraded = { name: "runner", bests: { courseA: 88 }, sound: true }
const create = legacy.write({ slot, value: original, expectedRevision: 0 })

it.effect("migration validates decoded values at each version, leaves disk unchanged and retains the prior revision", () =>
  Effect.gen(function*() {
    assert.ok(Option.isNone(yield* progress.read(slot)))
    assert.equal(yield* create, 1)
    const store = yield* Save.Store
    assert.deepEqual(yield* store.read({ name: "progress", slot }, false), {
      version: 1, revision: 1, json: '{"name":"runner","best":"88"}'
    })
    const migrated = Option.getOrThrow(yield* progress.read(slot))
    assert.deepEqual(migrated, { value: upgraded, storedVersion: 1, revision: 1 })
    assert.deepEqual(Option.getOrThrow(yield* progress.read(slot)), migrated)
    assert.deepEqual(Option.getOrThrow(yield* legacy.read(slot)).value, original)
    assert.ok(Option.isNone(yield* progress.readPrevious(slot)))
    assert.equal(yield* progress.write({ slot, value: migrated.value, expectedRevision: migrated.revision }), 2)
    assert.deepEqual(Option.getOrThrow(yield* progress.readPrevious(slot)), migrated)
    assert.deepEqual(Option.getOrThrow(yield* progress.read(slot)), { ...migrated, storedVersion: 3, revision: 2 })
    const error = yield* Effect.flip(legacy.read(slot))
    assert.ok(error instanceof Save.NewerVersion)
    assert.equal(error.storedVersion, 3)
    assert.ok((yield* Effect.flip(legacy.write({ slot, value: original, expectedRevision: 2 }))) instanceof Save.NewerVersion)
    assert.equal(Option.getOrThrow(yield* progress.read(slot)).revision, 2)
  }).pipe(Effect.provide(Save.memory)))

it.effect("stale writes and invalid inputs preserve both revisions, including across concurrent writers", () =>
  Effect.gen(function*() {
    yield* create
    const attempts = yield* Effect.forEach([75, 77], best => Effect.exit(legacy.write({
      slot, value: { ...original, best }, expectedRevision: 1
    })), { concurrency: "unbounded" })
    assert.equal(attempts.filter(Exit.isSuccess).length, 1)
    const conflict = yield* Effect.flip(create)
    assert.ok(conflict instanceof Save.Conflict)
    assert.equal(conflict.expectedRevision, 0)
    assert.equal(conflict.actualRevision, 2)
    for (const value of [{ ...original, extra: true }, { ...original, best: "5" }]) {
      assert.ok((yield* Effect.flip(legacy.write({ slot, value: value as never, expectedRevision: 2 }))) instanceof Save.InvalidValue)
    }
    assert.equal(Option.getOrThrow(yield* legacy.read(slot)).revision, 2)
    assert.deepEqual(Option.getOrThrow(yield* legacy.readPrevious(slot)).value, original)
    assert.equal(yield* legacy.write({ slot: "another", value: original, expectedRevision: 0 }), 1)
    const other = Save.define("settings", { version: 1, schema: Schema.Boolean })
    assert.equal(yield* other.write({ slot, value: false, expectedRevision: 0 }), 1)
    assert.equal(Option.getOrThrow(yield* other.read(slot)).value, false)
  }).pipe(Effect.provide(Save.memory)))

it.effect("damaged data can be recovered explicitly from the previous revision", () =>
  Effect.gen(function*() {
    yield* create
    const store = yield* Save.Store
    yield* store.compareAndSet({ name: progress.name, slot, version: 3, json: "{", expectedRevision: 1 })
    const bad = yield* Effect.flip(progress.read(slot))
    assert.ok(bad instanceof Save.CorruptSave)
    assert.equal(bad.revision, 2)
    const prior = Option.getOrThrow(yield* progress.readPrevious(slot))
    assert.equal(yield* progress.write({ slot, value: prior.value, expectedRevision: bad.revision }), 3)
    assert.deepEqual(Option.getOrThrow(yield* progress.read(slot)).value, upgraded)
  }).pipe(Effect.provide(Save.memory)))

it.effect("a broken migration cannot be hidden by a later upgrade or modify the stored profile", () =>
  Effect.gen(function*() {
    yield* create
    let runs = 0
    for (const upgrade of [
      () => ({ ...original, sound: 0 }), () => { throw new Error("failed") },
      () => Effect.succeed({ ...original, sound: false })
    ]) {
      const broken = Save.define("progress", { version: 3, schema: v3, migrations: [
        Save.migrate(1, 2, v1, upgrade as () => unknown), Save.migrate(2, 3, v2, () => { runs++; return upgraded })
      ] })
      assert.ok((yield* Effect.flip(broken.read(slot))) instanceof Save.CorruptSave)
    }
    assert.equal(runs, 0)
    assert.deepEqual(Option.getOrThrow(yield* legacy.read(slot)).value, original)
    const first = Save.migrate(1, 2, v1, () => ({}))
    assert.throws(() => Save.migrate(2, 1, v2, () => original), /advance/)
    assert.throws(() => Save.define("x", { version: 2, schema: v2, migrations: [first, first] }), /Invalid migration/)
    assert.throws(() => Save.define("x", { version: 3, schema: v3, migrations: [first] }), /Missing migration/)
  }).pipe(Effect.provide(Save.memory)))

it.effect("IndexedDB is optional and reports a typed error on an unavailable host", () => Effect.gen(function*() {
  const error = yield* Effect.scoped(Effect.flip(IndexedDB.make("arcadekit-test")))
  assert.ok(error instanceof Save.StorageError)
  assert.equal(error.operation, "open")
}))
