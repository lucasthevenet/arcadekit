import * as Clock from "effect/Clock"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { capacity } from "../internal/runtime.js"
import { randomId } from "../internal/randomId.js"

export interface Identity {
  /** Stable account key. Only display names and room-local IDs are shared with other members. */
  readonly id: string
  readonly name: string
}

export type Verify<Proof, E, R = never> = (proof: Proof) => Effect.Effect<Identity, E, R>

export class Failure extends Data.TaggedError("AuthenticationFailed")<{
  readonly reason: "invalid" | "capacity" | "closed"
}> {}

export interface Ticket {
  readonly credential: string
  readonly expiresAt: number
}

/** In-process bearer credentials for guests. Supply your own Verify for account sessions. */
export function guests(options: { readonly ttlMs?: number; readonly capacity?: number } = {}) {
  return Effect.gen(function*() {
    const ttl = capacity(options.ttlMs ?? 3_600_000)
    const limit = capacity(options.capacity ?? 1024)
    const clock = yield* Clock.Clock
    const entries = new Map<string, { identity: Identity; expiresAt: number }>()
    let closed = false
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      closed = true
      entries.clear()
    }))

    function issue(name: string): Effect.Effect<Ticket, Failure> {
      return Effect.suspend(() => {
        if (closed) return Effect.fail(new Failure({ reason: "closed" }))
        if (typeof name !== "string" || !name.trim() || name.length > 64) {
          return Effect.fail(new Failure({ reason: "invalid" }))
        }
        const now = clock.currentTimeMillisUnsafe()
        if (entries.size >= limit) {
          for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key)
          if (entries.size >= limit) return Effect.fail(new Failure({ reason: "capacity" }))
        }
        const credential = randomId()
        const expiresAt = now + ttl
        const identity = Object.freeze({ id: randomId(), name: name.trim() })
        entries.set(credential, { identity, expiresAt })
        return Effect.succeed(Object.freeze({ credential, expiresAt }))
      })
    }

    const authenticate: Verify<string, Failure> = credential => Effect.suspend(() => {
      if (closed) return Effect.fail(new Failure({ reason: "closed" }))
      const entry = entries.get(credential)
      if (!entry || entry.expiresAt <= clock.currentTimeMillisUnsafe()) {
        entries.delete(credential)
        return Effect.fail(new Failure({ reason: "invalid" }))
      }
      return Effect.succeed(entry.identity)
    })
    return { issue, authenticate, revoke: (credential: string) => Effect.sync(() => entries.delete(credential)) }
  })
}
