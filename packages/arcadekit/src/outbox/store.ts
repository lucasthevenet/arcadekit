import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

export class Failure extends Data.TaggedError("OutboxFailure")<{
  readonly reason: "conflict" | "invalid" | "storage"
  readonly cause: unknown
}> {}
export function failure(cause: unknown) {
  return cause instanceof Failure ? cause : new Failure({ reason: "storage", cause })
}

const uint = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const row = Schema.Struct({
  queue: Schema.String, key: Schema.String, version: uint, result: Schema.String, message: Schema.String,
  status: Schema.Literals(["pending", "leased", "delivered", "dead"]), due: Schema.NullOr(uint),
  attempts: uint, token: uint
})
export type Row = typeof row.Type
export type Selector = { readonly queue: string } & ({ readonly key: string } | { readonly due: number })
export type Change<A> = (current: Row | undefined) => { readonly value: A; readonly write?: Row }
export interface Store {
  /** Select and optionally replace one record in a single serializable transaction. */
  readonly transaction: <A>(selector: Selector, change: Change<A>) => Effect.Effect<A, Failure>
}

const decode = Schema.decodeUnknownSync(row, { onExcessProperty: "error" })
export function check(selector: Selector, input: unknown): Row | undefined {
  if (input === undefined) return
  const r = decode(input)
  if (r.queue !== selector.queue || !r.key.trim() || r.version === 0 ||
      ("key" in selector ? r.key !== selector.key : r.due === null || r.due > selector.due) ||
      (r.due === null) !== (r.status === "delivered" || r.status === "dead")) {
    throw new TypeError("Invalid outbox record")
  }
  return Object.freeze(r)
}

export function memory(): Store {
  const rows = new Map<string, Row>()
  return {
    transaction: (selector, change) => Effect.try({
      try() {
        let current: Row | undefined
        if ("key" in selector) current = rows.get(JSON.stringify([selector.queue, selector.key]))
        else for (const r of rows.values()) {
          if (r.queue === selector.queue && r.due !== null && r.due <= selector.due &&
            (!current || r.due < current.due! || r.due === current.due && r.key < current.key)) current = r
        }
        const { value, write } = change(current)
        if (write) rows.set(JSON.stringify([write.queue, write.key]), Object.freeze(write))
        return value
      },
      catch: failure
    })
  }
}
