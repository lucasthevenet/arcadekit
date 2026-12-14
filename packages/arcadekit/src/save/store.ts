import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

export interface Key {
  readonly name: string
  readonly slot: string
}

export class Conflict extends Data.TaggedError("Conflict")<Key & {
  readonly expectedRevision: number
  readonly actualRevision: number
}> {}
export class NewerVersion extends Data.TaggedError("NewerVersion")<Key & {
  readonly storedVersion: number
  readonly version: number
}> {}
export class CorruptSave extends Data.TaggedError("CorruptSave")<Key & {
  readonly revision?: number
  readonly cause: unknown
}> {}
export class InvalidValue extends Data.TaggedError("InvalidValue")<Key & { readonly cause: unknown }> {}
export class QuotaExceeded extends Data.TaggedError("QuotaExceeded")<{ readonly cause: unknown }> {}
export class StorageError extends Data.TaggedError("StorageError")<{
  readonly operation: "open" | "read" | "write"
  readonly cause: unknown
}> {}

export type ReadError = StorageError | CorruptSave | NewerVersion
export type WriteError = ReadError | Conflict | InvalidValue | QuotaExceeded

const positive = Schema.Int.check(Schema.isGreaterThan(0))
const entry = Schema.Struct({ revision: positive, version: positive, json: Schema.String })
const decode = Schema.decodeUnknownSync(entry, { onExcessProperty: "error" })

export type Entry = typeof entry.Type
export interface Change extends Key {
  readonly expectedRevision: number
  readonly version: number
  readonly json: string
}

/** Backends compare the revision and rotate the current and previous entries in one transaction. */
export interface Service {
  readonly read: (key: Key, previous: boolean) => Effect.Effect<Entry | undefined, StorageError | CorruptSave>
  readonly compareAndSet: (change: Change) => Effect.Effect<number, WriteError>
}

export class Store extends Context.Service<Store, Service>()("arcadekit/Save/Store") {}

interface History {
  readonly current: Entry
  readonly previous: Entry | undefined
}

// Validate only the requested revision so a damaged current value cannot hide a recoverable backup.
export function select(key: Key, data: unknown, previous: boolean): Entry | undefined {
  if (data === undefined) return undefined
  try {
    if (!data || typeof data !== "object") throw new TypeError("Expected save history")
    if (previous) return "previous" in data && data.previous !== undefined ? decode(data.previous) : undefined
    if (!("current" in data)) throw new TypeError("Missing current save")
    return decode(data.current)
  } catch (cause) {
    throw new CorruptSave({ name: key.name, slot: key.slot, cause })
  }
}

export function revise(change: Change, data: unknown): History {
  const { name, slot, expectedRevision, version, json } = change
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      !Number.isSafeInteger(version) || version < 1 || typeof json !== "string") {
    throw new InvalidValue({ name, slot, cause: new TypeError("Invalid save metadata") })
  }
  const previous = select(change, data, false)
  const actualRevision = previous?.revision ?? 0
  if (previous && previous.version > version) {
    throw new NewerVersion({ name, slot, storedVersion: previous.version, version })
  }
  if (expectedRevision !== actualRevision) {
    throw new Conflict({ name, slot, expectedRevision, actualRevision })
  }
  if (actualRevision === Number.MAX_SAFE_INTEGER) throw new RangeError("Save revision overflow")
  return { current: { revision: actualRevision + 1, version, json }, previous }
}

export function storageError(operation: "open" | "write", cause: unknown) {
  if (cause && typeof cause === "object" && "name" in cause && cause.name === "QuotaExceededError") {
    return new QuotaExceeded({ cause })
  }
  return new StorageError({ operation, cause })
}

export function writeError(cause: unknown): WriteError {
  if (cause instanceof Conflict || cause instanceof NewerVersion ||
      cause instanceof InvalidValue || cause instanceof CorruptSave) return cause
  return storageError("write", cause)
}

export function readError(cause: unknown) {
  return cause instanceof CorruptSave ? cause : new StorageError({ operation: "read", cause })
}

/** A fresh isolated store per evaluation. Memory and IndexedDB use the same revision rules. */
export const makeMemory = Effect.sync((): Service => {
  const records = new Map<string, History>()
  const id = ({ name, slot }: Key) => JSON.stringify([name, slot])
  return {
    read: (key, previous) => Effect.try({ try: () => select(key, records.get(id(key)), previous), catch: readError }),
    compareAndSet: change => Effect.try({
      try() {
        const key = id(change)
        const history = revise(change, records.get(key))
        records.set(key, history)
        return history.current.revision
      },
      catch: writeError
    })
  }
})

export const memory = Layer.effect(Store, makeMemory)
