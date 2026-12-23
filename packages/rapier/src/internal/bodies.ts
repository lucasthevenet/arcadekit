import * as Equal from "effect/Equal"
import type { Entity } from "arcadekit/ecs"
import type { Physics } from "arcadekit/physics"

/** The shared layer needs only collision metadata. Geometry and motion stay in the dimensional adapters. */
export interface Material {
  readonly sensor?: boolean
  readonly groups?: number
}

export type Binding<B extends Material = Material> = Physics.Link<B>

/** A native world and the bodies behind its colliders. */
export interface Live<W, B extends Material> {
  readonly world: W
  readonly colliders: ReadonlyMap<number, Binding<B>>
}

interface Rows<Row> {
  readonly forEach: (f: (row: Row) => undefined) => undefined
}

/** Remove stale bodies before creating replacements, always in ECS slot order. */
export function reconcile<B extends Material, Row extends { readonly entity: Entity.Entity; readonly body: B }>(
  previous: readonly Binding<B>[], rows: Rows<Row>,
  remove: (link: Binding<B>) => void,
  update: (row: Row, prior: Binding<B> | undefined) => Binding<B>
) {
  const prior = new Map(previous.map(link => [link.entity.index, link]))
  const retired = new Set(prior.keys())
  if (prior.size) rows.forEach(({ entity, body }) => {
    const link = prior.get(entity.index)
    if (link && link.entity.generation === entity.generation && Equal.equals(link.config, body)) {
      retired.delete(entity.index)
    }
  })
  for (const index of retired) {
    remove(prior.get(index)!)
    prior.delete(index)
  }

  const links: Binding<B>[] = []
  const colliders = new Map<number, Binding<B>>()
  rows.forEach(row => {
    const link = update(row, prior.get(row.entity.index))
    links.push(link)
    colliders.set(link.collider, link)
  })
  return { links, colliders, retired }
}
