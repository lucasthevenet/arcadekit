import * as Schema from "effect/Schema"
import { freeze } from "../data.js"
import { ref } from "./definition.js"
import type { Binding, Material } from "./bodies.js"

export const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
export const positive = scalar.check(Schema.makeFilter(n => Math.fround(n) > 0))
export const spring = {
  length: scalar.check(Schema.isGreaterThanOrEqualTo(0)),
  stiffness: positive, damping: scalar.check(Schema.isGreaterThanOrEqualTo(0))
}
export const drive = {
  limits: Schema.optionalKey(Schema.Tuple([scalar, scalar]).check(Schema.makeFilter(([lo, hi]) => lo <= hi))),
  motor: Schema.optionalKey(Schema.Struct({ speed: scalar, factor: positive }))
}
export function anchors<V extends Schema.Top>(vector: V) {
  return {
    parent: ref, parentAnchor: Schema.optionalKey(vector), anchor: Schema.optionalKey(vector),
    contacts: Schema.optionalKey(Schema.Boolean)
  }
}

export function builder<A extends { readonly kind: string }>(schema: Schema.Codec<A>) {
  const decode = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  return <K extends A["kind"]>(kind: K) => (options: Omit<Extract<A, { kind: K }>, "kind">) =>
    freeze(decode({ ...options, kind })) as Extract<A, { kind: K }>
}

interface Linked { readonly parent: typeof ref.Type }

/** Rapier removes incident joints with a retired body. Preserve all other solver handles and impulses. */
export function connect<J extends Linked, B extends Material & { readonly joints?: readonly J[] }>(
  previous: readonly Binding<B>[], links: readonly Binding<B>[],
  create: (parent: number, body: number, joint: J) => void
) {
  if (!links.some(l => l.config.joints?.length)) return
  const bodies = new Map(links.map(l => [l.entity.index, l]))
  const retained = new Set(previous)
  for (const link of links) {
    for (const joint of link.config.joints ?? []) {
      const parent = bodies.get(joint.parent.index)
      if (!parent || parent.entity.generation !== joint.parent.generation) continue
      if (parent === link) throw new TypeError("Cannot join a body to itself")
      if (!retained.has(link) || !retained.has(parent)) create(parent.body, link.body, joint)
    }
  }
}
