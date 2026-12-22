import type { Schema } from "effect"

export type Fields = Schema.Struct.Fields
type Value<Tag extends string, F extends Fields> = { readonly _tag: Tag } & Schema.Struct<F>["Type"]

/** A tagged payload: constructor, type and codec in one class. */
export type Declaration<Kind extends string, Tag extends string, F extends Fields> =
  Schema.Class<Value<Tag, F>, Schema.TaggedStruct<Tag, F>, {}> & { readonly kind: Kind; readonly tag: Tag }

export interface Declared<Kind extends string> extends Schema.ConstraintCodec<{ readonly _tag: string }, unknown> {
  readonly kind: Kind
  readonly tag: string
}
