import type { Schema } from "effect"

/** Messages and events stay what they are today: a tagged Effect class that is constructor, type and codec. */
export type Declaration<Kind extends string, Tag extends string, F extends Schema.Struct.Fields> =
  & Schema.Class<{ readonly _tag: Tag } & Schema.Struct<F>["Type"], Schema.TaggedStruct<Tag, F>, {}>
  & { readonly kind: Kind; readonly tag: Tag }

export interface Named<Kind extends string> extends Schema.ConstraintCodec<{ readonly _tag: string }, unknown> {
  readonly tag: string
  readonly kind: Kind
}
