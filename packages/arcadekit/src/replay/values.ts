import type * as Schema from "effect/Schema"

export type Json = Schema.Json
export interface Difference {
  readonly path: readonly (string | number)[]
  readonly expected: Json | undefined
  readonly actual: Json | undefined
}

// Object insertion order is incidental. Arrays (including event and entity order) are significant.
function canonical(value: Json): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  const record = value as Schema.JsonObject
  return "{" + Object.keys(record).sort().map(k => JSON.stringify(k) + ":" + canonical(record[k]!)).join(",") + "}"
}

/** Fast diagnostic fingerprint, never an authentication check. */
export function hash(value: Json): string {
  const text = canonical(value)
  let a = 0x811c9dc5
  let b = 0x9e3779b9
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x5bd1e995)
    b ^= b >>> 13
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0")
}

export function diff(expected: Json | undefined, actual: Json | undefined): Difference | undefined {
  if (expected === actual) return
  if (Array.isArray(expected) && Array.isArray(actual)) {
    for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
      const mismatch = diff(expected[i], actual[i])
      if (mismatch) return { ...mismatch, path: [i, ...mismatch.path] }
    }
    return
  }
  if (expected && actual && typeof expected === "object" && typeof actual === "object" &&
      !Array.isArray(expected) && !Array.isArray(actual)) {
    const a = expected as Schema.JsonObject
    const b = actual as Schema.JsonObject
    for (const key of Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort()) {
      const mismatch = diff(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined)
      if (mismatch) return { ...mismatch, path: [key, ...mismatch.path] }
    }
    return
  }
  return { path: [], expected, actual }
}
