import type * as Schema from "effect/Schema"
import { type Free, named } from "./internal/names.js"

export interface Any {
  readonly kind: "Resource"
  readonly name: string
  readonly schema: Schema.ConstraintCodec<unknown, unknown>
  readonly initial: () => unknown
}
export type Data<R> = R extends { readonly schema: infer S extends Schema.Constraint } ? S["Type"] : never

/**
 * One value for the whole world of a scene, such as the wind. A rule lists it in `read` or `write` like a component, and
 * the scene has it because a rule asks for it. The initializer runs once for each fresh world.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Resource } from "arcadekit"
 *
 * export const Wind = Resource.make("Wind", Schema.Finite, () => 0)
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const N extends string, S extends Schema.ConstraintCodec<unknown, unknown>>(
  name: Free<N>, schema: S, initial: () => S["Type"]
) {
  return Object.freeze({ kind: "Resource" as const, name: named(name, "A resource") as N, schema, initial })
}
