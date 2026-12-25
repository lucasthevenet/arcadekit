/** A part has one name. What it is called on `$`, in a row and in a spawn follows from it. */

/** The last part of a name after a dot, with a small first letter: `Physics2D.Velocity` is `velocity`. */
export type KeyOf<N extends string> = N extends `${string}.${infer Rest}` ? KeyOf<Rest> : Uncapitalize<N>

export function keyOf(name: string): string {
  const last = name.slice(name.lastIndexOf(".") + 1)
  return last.slice(0, 1).toLowerCase() + last.slice(1)
}

/** The names `$` has of its own, which a part cannot take. */
export type Reserved =
  | "entity" | "state" | "owner" | "tick" | "dt" | "random" | "input" | "seats" | "queries" | "send" | "emit" | "spawn"
  | "despawn" | "attach" | "detach" | "relate" | "unrelate" | "has" | "get" | "targets" | "sources" | "length"

const reserved: ReadonlySet<string> = new Set([
  "entity", "state", "owner", "tick", "dt", "random", "input", "seats", "queries", "send", "emit", "spawn", "despawn",
  "attach", "detach", "relate", "unrelate", "has", "get", "targets", "sources", "length"
] satisfies readonly Reserved[])

/**
 * The name itself, or what is wrong with it. It does not ask with `KeyOf`, because then TypeScript would not let a
 * generic function pass on a name that it does not know yet.
 */
export type Free<N extends string> = Uncapitalize<N> extends Reserved | `${string}.${Reserved | Capitalize<Reserved>}`
  ? `${KeyOf<N>} is a name of $. Call this something else` : N

/** What `Free` refuses is said to a caller without types too. */
export function named(name: string, what: string): string {
  const key = keyOf(name)
  if (!key.trim()) throw new TypeError(`${what} needs a name`)
  if (reserved.has(key)) throw new TypeError(`${key} is a name of $. Call this something else`)
  return name
}
