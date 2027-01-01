import * as Effect from "effect/Effect"

/** Cache branches for shared subtrees and cycles. Flat records need no traversal cache. */
const frozen = new WeakSet<object>()
/** What {@link sealed} was called for. */
const seals = new WeakSet<object>()

/**
 * Recursively freeze records and arrays in place and return the original value.
 * Shared references are preserved. Mutable containers such as maps, sets, dates
 * and typed arrays cause a `TypeError`.
 *
 * @example
 * ```ts
 * import { freeze } from "arcadekit/Utils"
 *
 * const spawn = freeze({ position: { x: 4, y: 2 }, tags: ["player"] })
 * Object.isFrozen(spawn.position) // true
 * ```
 *
 * @since 1.0.0-alpha.1
 */
export const freeze = <A>(value: A): A => walk(value, false)

/** Freeze a value that a commit has to hold. What a node offers looks like data, and goes stale as soon as the match goes back. */
export const freezeState = <A>(value: A): A => walk(value, true)

/** Freeze an object that has nothing in it to freeze, no node and no geometry. So nobody looks through its fields. */
export function sealed(value: object) {
  frozen.add(Object.freeze(value))
  seals.add(value)
}
export const isSealed = (value: object) => seals.has(value)

function walk<A>(value: A, state: boolean): A {
  if (state && (typeof value === "function" || Effect.isEffect(value))) {
    throw new TypeError("A state holds data, and this is a function or an Effect. To remember a node, keep its Node.self")
  }
  if (value && typeof value === "object" && !frozen.has(value)) {
    if (value instanceof Map || value instanceof Set || value instanceof Date || ArrayBuffer.isView(value) ||
        value instanceof ArrayBuffer || value instanceof WeakMap || value instanceof WeakSet) {
      throw new TypeError("Mutable containers do not belong in the state of a game")
    }
    Object.freeze(value)
    let branch = false
    try {
      for (const child of Object.values(value)) {
        if (child === null || typeof child !== "object" && !(state && typeof child === "function")) continue
        if (!branch && typeof child === "object") {
          // Register before descending, even when the first child points back to us.
          frozen.add(value)
          branch = true
        }
        walk(child, state)
      }
    } catch (error) {
      if (branch) frozen.delete(value)
      throw error
    }
  }
  return value
}

export function sync(value: unknown) {
  if (Effect.isEffect(value) || (value && typeof value === "object" && "then" in value)) {
    throw new TypeError("Simulation handlers must be synchronous")
  }
}
