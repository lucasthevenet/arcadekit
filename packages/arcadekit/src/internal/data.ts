/** State consists of immutable records, arrays and scalars. Avoid traversing shared subtrees twice. */
const frozen = new WeakSet<object>()
/** Recursively freeze scene data in place. Mutable containers such as maps and typed arrays are rejected. */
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
