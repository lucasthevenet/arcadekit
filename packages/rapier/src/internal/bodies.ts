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

/** What a rate changes on a native body of either dimension. */
interface Paced {
  effectiveInvMass(): { readonly x: number }
  invMass(): number
  lockTranslations(locked: boolean, wake: boolean): void
  lockRotations(locked: boolean, wake: boolean): void
  gravityScale(): number
  setGravityScale(scale: number, wake: boolean): void
  linearDamping(): number
  setLinearDamping(damping: number): void
  angularDamping(): number
  setAngularDamping(damping: number): void
  wakeUp(): void
}

interface Forces {
  readonly gravityScale?: number
  readonly linearDamping?: number
  readonly angularDamping?: number
  readonly lockRotation?: boolean
}

/**
 * Let `rate` of each step go by for a dynamic body. What the last step set is read from the body itself, so a restored
 * world goes on the same way.
 */
export function pace(
  rb: Paced, { gravityScale = 1, linearDamping = 0, angularDamping = 0, lockRotation = false }: Forces, rate: number
) {
  // Rapier drops the contacts between two fixed bodies, so a frozen body stays dynamic and has its axes locked.
  const frozen = rate === 0
  if (frozen !== (rb.effectiveInvMass().x === 0 && rb.invMass() !== 0)) {
    rb.lockTranslations(frozen, true)
    rb.lockRotations(frozen || lockRotation, true)
  }
  // The velocity goes with the rate, and so does the time in which gravity adds to it.
  const gravity = Math.fround(gravityScale * rate * rate)
  if (rb.gravityScale() !== gravity) rb.setGravityScale(gravity, true)
  const linear = Math.fround(linearDamping * rate), angular = Math.fround(angularDamping * rate)
  if (rb.linearDamping() !== linear) rb.setLinearDamping(linear)
  if (rb.angularDamping() !== angular) rb.setAngularDamping(angular)
  // A slowed body looks like one at rest and would fall asleep in the air.
  if (rate !== 1 && !frozen) rb.wakeUp()
}

/** A velocity or an impulse as the solver takes it. A velocity divided by the rate comes back as the same f32. */
export const paced = (velocity: number, rate: number) => rate === 1 ? velocity : Math.fround(velocity * rate)
