import * as Effect from "effect/Effect"

/** Cache branches for shared subtrees and cycles. Flat records need no traversal cache. */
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
    let branch = false
    try {
      for (const child of Object.values(value)) {
        if (child === null || typeof child !== "object") continue
        if (!branch) {
          // Register before descending, even when the first child points back to us.
          frozen.add(value)
          branch = true
        }
        freeze(child)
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

/** Values by what `of` answers for each. Groups and their members keep the order of the values. */
export function grouped<K, V>(values: Iterable<V>, of: (value: V) => K): ReadonlyMap<K, readonly V[]> {
  const groups = new Map<K, V[]>()
  for (const value of values) {
    const key = of(value), known = groups.get(key)
    if (known) known.push(value)
    else groups.set(key, [value])
  }
  return groups
}
