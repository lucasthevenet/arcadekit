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

/**
 * Point at one other entity at most. A rule that reads the relation has that entity, or `undefined`, and a spawn has to
 * say whom, or `null`.
 *
 * @example
 * ```ts
 * import { Behavior, Component, Entity, Field, Relation } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32(0) })
 * // A saddle goes when its horse does.
 * const Mount = Relation.one("Mount", { onDelete: "cascade" })
 * const Ride = Behavior.make("Ride", {
 *   read: [Mount],
 *   write: [Position],
 *   step: ({ mount, position, get }) => {
 *     const horse = mount && get(mount, Position)
 *     if (horse) position.x = horse.x
 *   }
 * })
 * export const Saddle = Entity.make("Saddle", { has: [Position, Mount, Ride] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const one = make("one")
/**
 * Point at any number of other entities. A rule that reads the relation has a list of them.
 *
 * @example
 * ```ts
 * import { Behavior, Relation } from "arcadekit"
 *
 * const Crew = Relation.many("Crew")
 * export const Sail = Behavior.make("Sail", {
 *   read: [Crew],
 *   step: ({ crew, despawn }) => { if (crew.length === 0) despawn() }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const many = make("many")
/**
 * Edges point from child to parent. A child can have at most one parent, and nobody is above itself.
 *
 * @example
 * ```ts
 * import { Entity, Relation, World } from "arcadekit"
 *
 * const Parent = Relation.parent("Parent", { onDelete: "cascade" })
 * const Bone = Entity.make("Bone", { has: [Parent] })
 * export const arm = World.make({ entities: [Bone] }).initial(arm => {
 *   const shoulder = arm.spawn(Bone, { parent: null })
 *   arm.spawn(Bone, { parent: shoulder })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const parent = make("parent")
