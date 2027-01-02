import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { diff } from "../internal/values.js"
import { Failure, type Store, type Row } from "./store.js"

export { Failure, memory, type Store, type Row, type Selector, type Change } from "./store.js"
type Codec = Schema.ConstraintCodec<unknown, unknown>
export interface Options<A extends Codec, M extends Codec> {
  readonly name: string
  readonly version: number
  readonly result: A
  readonly message: M
  readonly leaseMs?: number
  readonly retryMs?: number
  readonly maxRetryMs?: number
  readonly maxAttempts?: number
  readonly now?: Effect.Effect<number>
}
export interface Entry<A, M> {
  readonly key: string
  readonly result: A
  readonly message: M
}
export interface Record<A, M> extends Entry<A, M> {
  readonly attempts: number
  readonly status: Row["status"]
  readonly due: number | null
}
export type Outcome<E> =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Delivered" | "Superseded"; readonly key: string }
  | { readonly _tag: "Retry" | "Dead"; readonly key: string; readonly error: E }
export interface Queue<A, M> {
  readonly commit: (entry: Entry<A, M>) => Effect.Effect<"inserted" | "duplicate", Failure>
  readonly read: (key: string) => Effect.Effect<Record<A, M> | undefined, Failure>
  readonly awaitStored: (key: string) => Effect.Effect<Record<A, M>, Failure>
  readonly redrive: (key: string) => Effect.Effect<boolean, Failure>
  readonly deliver: <E, R>(send: (entry: Entry<A, M>) => Effect.Effect<unknown, E, R>) => Effect.Effect<Outcome<E>, Failure, R>
  readonly run: <E, R>(send: (entry: Entry<A, M>) => Effect.Effect<unknown, E, R>,
    options?: { readonly pollMs?: number; readonly observe?: (outcome: Outcome<E>) => void }) => Effect.Effect<never, Failure, R>
}
const strict = { onExcessProperty: "error" } as const
function codec<S extends Codec>(schema: S) {
  const wire = Schema.fromJsonString(Schema.toCodecJson(schema))
  return { encode: Schema.encodeUnknownSync(wire, strict), decode: Schema.decodeUnknownSync(wire, strict) }
}
function time(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Failure({ reason: "invalid", cause: "Invalid outbox timestamp" })
  return n
}
function keyOf(key: string) {
  if (!key.trim()) throw new Failure({ reason: "invalid", cause: "Empty outbox key" })
  return key
}
const equal = (a: string, b: string) => a === b || diff(JSON.parse(a), JSON.parse(b)) === undefined

/** One stable business key owns an immutable result and a retryable message. */
export function make<A extends Codec, M extends Codec>(store: Store, options: Options<A, M>): Queue<A["Type"], M["Type"]> {
  const { name: queue, version, leaseMs = 30000, retryMs = 1000, maxRetryMs = 60000, maxAttempts = 8,
    now = Clock.currentTimeMillis } = options
  if (!queue.trim() || ![version, leaseMs, retryMs, maxRetryMs, maxAttempts].every(n => Number.isSafeInteger(n) && n > 0) ||
    maxRetryMs < retryMs) throw new RangeError("Invalid outbox options")
  const result = codec(options.result), message = codec(options.message)
  type Item = Entry<A["Type"], M["Type"]>
  function decode(row: Row): Record<A["Type"], M["Type"]> {
    if (row.version !== version) throw new Failure({ reason: "invalid", cause: "Outbox schema version mismatch" })
    return { key: row.key, result: result.decode(row.result), message: message.decode(row.message),
      due: row.due, attempts: row.attempts, status: row.status }
  }
  function commit(item: Item) {
    return Effect.gen(function*() {
      const at = yield* now
      const row = yield* Effect.try({
        try: (): Row => ({
          queue, version, key: keyOf(item.key), result: result.encode(item.result), message: message.encode(item.message),
          due: time(at), status: "pending", attempts: 0, token: 0
        }),
        catch: cause => new Failure({ reason: "invalid", cause })
      })
      return yield* store.transaction<"inserted" | "duplicate">({ queue, key: row.key }, prior => {
        if (!prior) return { value: "inserted", write: row }
        if (prior.version !== version || !equal(prior.result, row.result) || !equal(prior.message, row.message)) {
          throw new Failure({ reason: "conflict", cause: "Key reused with different data: " + row.key })
        }
        return { value: "duplicate" }
      })
    })
  }
  const read = (key: string) => !key.trim()
    ? Effect.fail(new Failure({ reason: "invalid", cause: "Empty outbox key" }))
    : store.transaction({ queue, key }, row => ({ value: row && decode(row) }))
  function awaitStored(key: string) {
    return Effect.gen(function*() {
      while (true) {
        const row = yield* read(key)
        if (row) return row
        yield* Effect.sleep(10)
      }
    })
  }
  const redrive = (key: string) => Effect.flatMap(now, at =>
    store.transaction({ queue, key }, row => {
      if (row?.status !== "dead") return { value: false }
      decode(row)
      return { value: true, write: { ...row, due: time(at), attempts: 0, status: "pending" } }
    }))
  function deliver<E, R>(send: (entry: Item) => Effect.Effect<unknown, E, R>) {
    return Effect.gen(function*() {
      const at = yield* now
      const claim = yield* store.transaction<{ readonly token: number; readonly item: Item } | undefined>(
        { queue, due: at }, row => {
          if (!row) return { value: undefined }
          const { key, message, result } = decode(row)
          const token = time(row.token + 1)
          return {
            value: { token, item: { key, message, result } },
            write: { ...row, token, attempts: time(row.attempts + 1), due: time(at + leaseMs), status: "leased" }
          }
        })
      if (!claim) return { _tag: "Idle" } as const
      const { key } = claim.item
      // The destination is outside the storage transaction. A crash here leaves a recoverable lease.
      const answer = yield* Effect.match(send(claim.item), {
        onFailure: error => ({ ok: false, error } as const), onSuccess: () => ({ ok: true } as const)
      })
      const finished = yield* now
      return yield* store.transaction<Outcome<E>>({ queue, key }, row => {
        if (row?.status !== "leased" || row.token !== claim.token) return { value: { _tag: "Superseded", key } }
        if (answer.ok) return {
          value: { _tag: "Delivered", key }, write: { ...row, status: "delivered", due: null }
        }
        const dead = row.attempts >= maxAttempts
        const delay = Math.min(maxRetryMs, retryMs * 2 ** (row.attempts - 1))
        return {
          value: { _tag: dead ? "Dead" : "Retry", key, error: answer.error },
          write: { ...row, status: dead ? "dead" : "pending", due: dead ? null : time(finished + delay) }
        }
      })
    })
  }
  const run: Queue<A["Type"], M["Type"]>["run"] = (send, settings = {}) => {
    const { pollMs = 250, observe } = settings
    if (!Number.isSafeInteger(pollMs) || pollMs <= 0) throw new RangeError("Invalid outbox polling interval")
    return Effect.forever(Effect.gen(function*() {
      const response = yield* deliver(send)
      observe?.(response)
      if (response._tag === "Idle") yield* Effect.sleep(pollMs)
    }))
  }
  return { read, commit, deliver, run, redrive, awaitStored }
}
