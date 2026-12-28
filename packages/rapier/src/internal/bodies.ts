import * as Equal from "effect/Equal"
import type { Entity } from "arcadekit/ecs"
import type { Physics } from "arcadekit/physics"

/** The shared layer needs only collision metadata. Geometry and motion stay in the dimensional adapters. */
export interface Material {
  readonly kind: string
  readonly sensor?: boolean
  readonly groups?: number
  readonly gravityScale?: number
  readonly linearDamping?: number
  readonly angularDamping?: number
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

/** What the native bodies of both dimensions share. */
interface Body<Type> {
  bodyType(): Type
  setBodyType(type: Type, wakeUp: boolean): void
  gravityScale(): number
  setGravityScale(factor: number, wakeUp: boolean): void
  linearDamping(): number
  setLinearDamping(factor: number): void
  angularDamping(): number
  setAngularDamping(factor: number): void
}

/**
 * Let only so much of a step pass for a dynamic body. Its velocity counts once in how far it goes, and gravity twice. What
 * the native body has is compared, so the next step, a snapshot and a branch all find out by themselves what to change.
 */
export function pace<Type>(
  { Dynamic, KinematicVelocityBased }: { readonly Dynamic: Type; readonly KinematicVelocityBased: Type },
  rb: Body<Type>, { kind, gravityScale = 1, linearDamping = 0, angularDamping = 0 }: Material, speed: number
) {
  if (kind !== "dynamic") return
  // Nothing moves a kinematic body without a velocity. A fixed one would end its contacts and begin them again.
  const type = speed > 0 ? Dynamic : KinematicVelocityBased
  if (rb.bodyType() !== type) rb.setBodyType(type, true)
  const gravity = Math.fround(gravityScale * speed * speed)
  if (rb.gravityScale() !== gravity) rb.setGravityScale(gravity, false)
  const linear = Math.fround(linearDamping * speed), angular = Math.fround(angularDamping * speed)
  if (rb.linearDamping() !== linear) rb.setLinearDamping(linear)
  if (rb.angularDamping() !== angular) rb.setAngularDamping(angular)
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
