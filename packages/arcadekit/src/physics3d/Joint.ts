import * as Schema from "effect/Schema"
import { anchors, builder, drive, positive, scalar, spring as elastic } from "../internal/physics/joints.js"
import * as Quat from "../math/Quat.js"

const vector = Schema.Struct({ x: scalar, y: scalar, z: scalar })
const axis = vector.check(Schema.makeFilter(v => Object.values(v).some(n => Math.fround(n) !== 0)))
const common = anchors(vector)
export const schema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("fixed"), ...common, rotation: Schema.optionalKey(Quat.schema) }),
  Schema.Struct({ kind: Schema.Literal("revolute"), ...common, axis, ...drive }),
  Schema.Struct({ kind: Schema.Literal("prismatic"), ...common, axis, ...drive }),
  Schema.Struct({ kind: Schema.Literal("spherical"), ...common }),
  Schema.Struct({ kind: Schema.Literal("rope"), ...common, length: positive }),
  Schema.Struct({ kind: Schema.Literal("spring"), ...common, ...elastic })
])
export type Definition = typeof schema.Type
const make = builder(schema)
export const fixed = make("fixed")
export const revolute = make("revolute")
export const prismatic = make("prismatic")
export const spherical = make("spherical")
export const rope = make("rope")
export const spring = make("spring")
