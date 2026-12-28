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

interface Body {
  gravityScale(): number
  setGravityScale(factor: number, wakeUp: boolean): void
  linearDamping(): number
  setLinearDamping(factor: number): void
  angularDamping(): number
  setAngularDamping(factor: number): void
  bodyType(): number
  setBodyType(type: number, wakeUp: boolean): void
  wakeUp(): void
}
export interface Forces {
  readonly kind: "dynamic" | "kinematic" | "fixed"
  readonly gravityScale?: number
  readonly linearDamping?: number
  readonly angularDamping?: number
}
type Types = { readonly Dynamic: number; readonly KinematicVelocityBased: number }

/**
 * Let a body live at a pace of its own, given that its velocity is in the time of the world. Where time goes half as fast,
 * a fall takes twice as long, so gravity is a quarter. One that stands still is in the way like a wall. It is kinematic then
 * and not fixed, because the solver ends the contacts of fixed bodies, and they would begin anew when it goes on.
 */
export function pace(types: Types, rb: Body, { kind, gravityScale = 1, linearDamping = 0, angularDamping = 0 }: Forces, pace: number) {
  if (kind === "fixed") return
  const type = pace > 0 && kind === "dynamic" ? types.Dynamic : types.KinematicVelocityBased
  if (rb.bodyType() !== type) rb.setBodyType(type, true)
  if (kind === "kinematic" || pace === 0) return
  // The solver puts what moves slowly to sleep. Here that may only be slow because its time is.
  if (pace < 1) rb.wakeUp()
  const gravity = Math.fround(gravityScale * pace * pace), linear = Math.fround(linearDamping * pace), angular = Math.fround(angularDamping * pace)
  if (rb.gravityScale() !== gravity) rb.setGravityScale(gravity, true)
  if (rb.linearDamping() !== linear) rb.setLinearDamping(linear)
  if (rb.angularDamping() !== angular) rb.setAngularDamping(angular)
}
