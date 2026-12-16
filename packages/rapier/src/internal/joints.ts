import type { Entity } from "arcadekit/ecs"
import type { Binding, Material } from "./bodies.js"

interface Linked { readonly parent: Entity.Ref }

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
