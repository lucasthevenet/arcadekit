import type * as Schema from "effect/Schema"

export interface Any {
  readonly name: string
  readonly schema: Schema.ConstraintCodec<unknown, unknown>
  readonly initial: () => unknown
}
export type Data<R extends Any> = R["schema"]["Type"]

/** One schema-backed value per world. The initializer runs once for each fresh instance. */
export function make<const N extends string, S extends Schema.ConstraintCodec<unknown, unknown>>(
  name: N, schema: S, initial: () => S["Type"]
) {
  if (!name.trim()) throw new TypeError("Expected a resource name")
  return Object.freeze({ name, schema, initial })
}
