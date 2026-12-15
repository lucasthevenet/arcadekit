import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import {
  CorruptSave, InvalidValue, NewerVersion, Store, type Entry, type ReadError, type WriteError
} from "./store.js"

export {
  Conflict, CorruptSave, InvalidValue, NewerVersion, QuotaExceeded, StorageError, Store, makeMemory, memory,
  type Change, type Entry, type Key, type ReadError, type Service, type WriteError
} from "./store.js"

type Codec = Schema.ConstraintCodec<unknown, unknown>
const strict = { onExcessProperty: "error" } as const

export interface Migration {
  readonly from: number
  readonly to: number
  readonly schema: Codec
  readonly upgrade: (value: never) => unknown
}

function checkVersion(version: number) {
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError("Expected a positive save version")
}

type Sync<A> = A extends PromiseLike<unknown> | Effect.Effect<unknown, unknown, unknown> ? never : A

/** Each upgrade takes decoded data and returns a value of the next schema's type. */
export function migrate<S extends Codec, A>(
  from: number, to: number, schema: S, upgrade: (value: S["Type"]) => A & Sync<A>
): Migration {
  checkVersion(from)
  checkVersion(to)
  if (to <= from) throw new RangeError("A migration must advance the version")
  return Object.freeze({ from, to, schema, upgrade })
}

export interface Revision<A> {
  readonly value: A
  readonly revision: number
  /** Version on disk, before any in-memory upgrades. */
  readonly storedVersion: number
}

export interface Write<A> {
  readonly slot: string
  readonly value: A
  /** Use zero to create a slot. Updates require the revision returned by a previous read or write. */
  readonly expectedRevision: number
}

export interface Definition<A> {
  readonly name: string
  readonly version: number
  readonly read: (slot: string) => Effect.Effect<Option.Option<Revision<A>>, ReadError, Store>
  readonly readPrevious: (slot: string) => Effect.Effect<Option.Option<Revision<A>>, ReadError, Store>
  readonly write: (request: Write<A>) => Effect.Effect<number, WriteError, Store>
}

const json = <S extends Codec>(schema: S) => Schema.fromJsonString(Schema.toCodecJson(schema))

/**
 * Declare a versioned save format. A slot identifies an individual save in that format. Pass the last observed revision when writing to detect concurrent changes.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Save } from "arcadekit/save"
 *
 * const Best = Save.define("best", { version: 1, schema: Schema.Int })
 * export const write = Best.write({
 *   slot: "local", value: 1200, expectedRevision: 0
 * }).pipe(Effect.provide(Save.memory))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<S extends Codec>(name: string, options: {
  readonly version: number
  readonly schema: S
  readonly migrations?: readonly Migration[]
}): Definition<S["Type"]> {
  const { schema, version, migrations = [] } = options
  if (!name.trim()) throw new TypeError("Expected a save name")
  checkVersion(version)
  const steps = new Map<number, Migration>()
  for (const step of migrations) {
    checkVersion(step.from)
    checkVersion(step.to)
    if (steps.has(step.from) || step.from >= step.to || step.to > version) {
      throw new TypeError(`Invalid migration from version ${step.from}`)
    }
    steps.set(step.from, Object.freeze({ ...step }))
  }
  for (const step of steps.values()) {
    if (step.to !== version && !steps.has(step.to)) throw new TypeError(`Missing migration from version ${step.to}`)
  }

  const codec = json(schema)
  const encode = Schema.encodeUnknownSync(codec, strict)
  const decode = Schema.decodeUnknownSync(codec, strict)

  function upgrade(entry: Entry): S["Type"] {
    if (entry.version === version) return decode(entry.json)
    let step = steps.get(entry.version)
    if (!step) throw new TypeError(`No migration from version ${entry.version}`)
    let value = Schema.decodeUnknownSync(json(step.schema), strict)(entry.json)
    for (;;) {
      const next = step.upgrade(value as never)
      if (Effect.isEffect(next) || (next && typeof next === "object" && "then" in next)) {
        throw new TypeError("Save migrations must be synchronous")
      }
      if (step.to === version) return Schema.decodeUnknownSync(Schema.toType(schema), strict)(next)
      step = steps.get(step.to)!
      value = Schema.decodeUnknownSync(Schema.toType(step.schema), strict)(next)
    }
  }

  const read = (slot: string, previous: boolean) => Effect.gen(function*() {
    const store = yield* Store
    const entry = yield* store.read({ name, slot }, previous)
    if (!entry) return Option.none()
    const { revision, version: storedVersion } = entry
    if (storedVersion > version) return yield* Effect.fail(new NewerVersion({ name, slot, storedVersion, version }))
    const value = yield* Effect.try({
      try: () => upgrade(entry),
      catch: cause => new CorruptSave({ name, slot, revision, cause })
    })
    return Option.some({ value, revision, storedVersion })
  })

  return {
    name, version,
    read: slot => read(slot, false),
    readPrevious: slot => read(slot, true),
    write: ({ slot, value, expectedRevision }) => Effect.gen(function*() {
      const store = yield* Store
      const encoded = yield* Effect.try({
        try: () => encode(value),
        catch: cause => new InvalidValue({ name, slot, cause })
      })
      return yield* store.compareAndSet({ name, slot, expectedRevision, version, json: encoded })
    })
  }
}
