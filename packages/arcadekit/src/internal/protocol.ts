import * as Schema from "effect/Schema"

export type Fields = Schema.Struct.Fields

/** Preserve the constructor input when this codec is used in a tagged message or event. */
export type ValueCodec<A, E = A> = Schema.Codec<A, E> & {
  readonly "~type.make.in": A
  readonly "~type.make": A
}

type Value<Tag extends string, F extends Fields> = { readonly _tag: Tag } & Schema.Struct<F>["Type"]

/** A protocol declaration doubles as a constructor and a synchronous Effect codec. */
export type Declaration<Kind extends string, Tag extends string, F extends Fields> =
  Schema.Class<Value<Tag, F>, Schema.TaggedStruct<Tag, F>, {}> & {
    readonly kind: Kind
    readonly tag: Tag
  }

export interface Named<Kind extends string> extends Schema.ConstraintCodec<{ readonly _tag: string }, unknown> {
  readonly tag: string
  readonly kind: Kind
}

export function declaration<Kind extends string, Tag extends string, F extends Fields>(
  kind: Kind,
  tag: Tag,
  fields: F
): Declaration<Kind, Tag, F> {
  if (!tag.trim() || Object.hasOwn(fields, "_tag")) {
    throw new TypeError("A message needs a nonempty name and cannot redefine _tag")
  }
  const base = Schema.TaggedClass<Value<Tag, F>>(tag)(tag, fields)
  return Object.assign(base, { kind, tag }) as unknown as Declaration<Kind, Tag, F>
}
