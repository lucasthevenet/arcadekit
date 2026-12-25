import type { Entity } from "arcadekit/ecs"
import type { Physics } from "arcadekit/physics"

/** The shared layer needs only collision metadata. Geometry and motion stay in the dimensional adapters. */
export interface Material {
  readonly sensor?: boolean
  readonly groups?: number
  readonly joints?: readonly { readonly parent: Entity.Ref; readonly motor?: unknown }[]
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

type Data = Readonly<Record<string, unknown>>

/**
 * Whether two values of plain data are equal, leaving out one key of the outer record. A world copies what is written to
 * it, so this runs for a moving target on every tick. `Equal` of Effect takes five times as long for records this small.
 */
export function alike(a: unknown, b: unknown, except?: string): boolean {
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  for (const key in a) if (key !== except && !alike((a as Data)[key], (b as Data)[key])) return false
  for (const key in b) if (key !== except && !(key in a)) return false
  return true
}

/**
 * Remove stale bodies before creating replacements, always in ECS slot order. A body whose joints alone changed stays,
 * and so do its contacts.
 */
export function reconcile<B extends Material, Row extends { readonly entity: Entity.Entity; readonly body: B }>(
  previous: readonly Binding<B>[], rows: Rows<Row>,
  remove: (link: Binding<B>) => void,
  update: (row: Row, prior: Binding<B> | undefined) => Binding<B>
) {
  const prior = new Map(previous.map(link => [link.entity.index, link]))
  const retired = new Set(prior.keys())
  if (prior.size) rows.forEach(({ entity, body }) => {
    const link = prior.get(entity.index)
    if (link && link.entity.generation === entity.generation && alike(link.config, body, "joints")) {
      retired.delete(entity.index)
    }
  })
  for (const index of retired) {
    remove(prior.get(index)!)
    prior.delete(index)
  }

  const links: Binding<B>[] = []
  rows.forEach(row => {
    const link = prior.get(row.entity.index)
    links.push(update(row, link && { ...link, config: row.body }))
  })
  return { links, retired }
}
