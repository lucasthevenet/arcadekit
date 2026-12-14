import type * as Entity from "./Entity.js"

export type Kind = "one" | "many" | "parent"
export interface Options {
  /** When the target disappears, unlink, delete the source too, or refuse deletion. */
  readonly onDelete?: "detach" | "cascade" | "restrict"
}
export interface Any {
  readonly name: string
  readonly kind: Kind
  readonly onDelete: NonNullable<Options["onDelete"]>
}

export interface Reader<L extends Any> {
  readonly targets: (source: Entity.Entity, relation: L) => readonly Entity.Entity[]
  readonly sources: (target: Entity.Entity, relation: L) => readonly Entity.Entity[]
}

function make<K extends Kind>(kind: K) {
  return <const N extends string>(name: N, options: Options = {}) => {
    if (!name.trim()) throw new TypeError("Expected a relation name")
    const onDelete = options.onDelete ?? "detach"
    if (!["detach", "cascade", "restrict"].includes(onDelete)) throw new TypeError("Unknown deletion policy")
    return Object.freeze({ name, kind, onDelete })
  }
}

export const one = make("one")
export const many = make("many")
/** Edges point from child to parent. A child can have at most one parent. */
export const parent = make("parent")
