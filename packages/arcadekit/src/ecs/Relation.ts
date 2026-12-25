import type { Id } from "./Id.js"
import { type Free, named } from "./internal/names.js"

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

/** What an entity holds of a relation: the one it points at, or all of them. */
export type Data<L> = L extends { readonly kind: "many" } ? readonly Id[] : Id | undefined

export interface Reader<L extends Any> {
  readonly targets: (source: Id, relation: L) => readonly Id[]
  readonly sources: (target: Id, relation: L) => readonly Id[]
}

function make<K extends Kind>(kind: K) {
  return <const N extends string>(name: Free<N>, options: Options = {}) => {
    const onDelete = options.onDelete ?? "detach"
    if (!["detach", "cascade", "restrict"].includes(onDelete)) throw new TypeError("Unknown deletion policy")
    return Object.freeze({ name: named(name, "A relation") as N, kind, onDelete })
  }
}

/** Point at one other entity at most. */
export const one = make("one")
/** Point at any number of other entities. */
export const many = make("many")
/** Edges point from child to parent. A child can have at most one parent. */
export const parent = make("parent")
