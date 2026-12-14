import * as Schema from "effect/Schema"

const length = Schema.Finite.check(Schema.makeFilter(n => Math.fround(n) > 0 && Number.isFinite(Math.fround(n))))
export const schema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("circle"), radius: length }),
  Schema.Struct({ kind: Schema.Literal("box"), width: length, height: length }),
  Schema.Struct({ kind: Schema.Literal("capsule"), length, radius: length })
])
export type Shape = typeof schema.Type

const check = Schema.decodeUnknownSync(schema)
export const circle = (radius: number): Shape => Object.freeze(check({ kind: "circle", radius }))
/** Full width and height in metres. */
export const box = (width: number, height: number): Shape => Object.freeze(check({ kind: "box", width, height }))
/** A vertical capsule. Length is the straight section between the semicircular ends. */
export const capsule = (length: number, radius: number): Shape => Object.freeze(check({ kind: "capsule", length, radius }))
