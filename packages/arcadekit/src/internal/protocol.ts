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

export function tagOf(value: unknown): string {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, "_tag") ||
      !("_tag" in value) || typeof value._tag !== "string") {
    throw new TypeError("Expected a tagged message")
  }
  return value._tag
}

export function handler<A extends (...args: never[]) => unknown>(handlers: Record<string, A>, tag: string): A {
  const fn = handlers[tag]
  if (!Object.hasOwn(handlers, tag) || typeof fn !== "function") throw new TypeError(`Missing handler for ${tag}`)
  return fn
}

export function registry<K extends string>(kind: K, list: readonly Named<K>[]) {
  const table = new Map<string, { schema: Named<K>; check: (value: unknown) => boolean }>()
  for (const schema of list) {
    const prior = table.get(schema.tag)
    if (schema.kind !== kind || (prior && prior.schema !== schema)) {
      throw new TypeError(`Conflicting ${kind} declaration for ${schema.tag}`)
    }
    table.set(schema.tag, { schema, check: Schema.is(schema) })
  }
  return table
}
