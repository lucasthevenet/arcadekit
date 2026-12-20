import * as Effect from "effect/Effect"

/** State consists of immutable records, arrays and scalars. Avoid traversing shared subtrees twice. */
const frozen = new WeakSet<object>()

/**
 * Recursively freeze scene records and arrays in place and return the original value.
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
export function freeze<A>(value: A): A {
  if (value && typeof value === "object" && !frozen.has(value)) {
    if (value instanceof Map || value instanceof Set || value instanceof Date || ArrayBuffer.isView(value) ||
        value instanceof ArrayBuffer || value instanceof WeakMap || value instanceof WeakSet) {
      throw new TypeError("Mutable containers do not belong in scene data")
    }
    Object.freeze(value)
    frozen.add(value)
    try {
      for (const child of Object.values(value)) freeze(child)
    } catch (error) {
      frozen.delete(value)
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
