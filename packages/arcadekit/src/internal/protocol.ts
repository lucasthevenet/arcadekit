import * as Schema from "effect/Schema"

export type Fields = Schema.Struct.Fields

/** Preserve the constructor input when this codec is used in a tagged message. */
export type ValueCodec<A, E = A> = Schema.Codec<A, E> & {
  readonly "~type.make.in": A
  readonly "~type.make": A
}

type Value<Tag extends string, F extends Fields> = { readonly _tag: Tag } & Schema.Struct<F>["Type"]

/** A protocol declaration doubles as a constructor and a synchronous Effect codec. */
export type Declaration<Tag extends string, F extends Fields, Extra = {}> =
  Schema.Class<Value<Tag, F> & Extra, Schema.TaggedStruct<Tag, F>, Extra> & { readonly tag: Tag }

export interface Named extends Schema.ConstraintCodec<{ readonly _tag: string }, unknown> {
  readonly tag: string
}

export function declaration<Tag extends string, F extends Fields, Extra = {}>(tag: Tag, fields: F): Declaration<Tag, F, Extra> {
  if (!tag.trim() || Object.hasOwn(fields, "_tag")) {
    throw new TypeError("A message needs a nonempty name and cannot redefine _tag")
  }
  for (const [field, schema] of Object.entries(fields)) {
    if (!Schema.isSchema(schema)) throw new TypeError(`The field ${field} of ${tag} is not a schema`)
  }
  const base = Schema.TaggedClass<Value<Tag, F>>(tag)(tag, fields)
  return Object.assign(base, { tag }) as unknown as Declaration<Tag, F, Extra>
}
