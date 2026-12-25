import * as Option from "effect/Option"
import type { Entity } from "arcadekit/ecs"
import type { Physics } from "arcadekit/physics"
import { freeze } from "arcadekit/Utils"
import type { Binding, Live, Material } from "./bodies.js"
import { compare } from "./contacts.js"

interface Lookup {
  readonly colliders: ReadonlyMap<number, Binding>
}
interface Collider { readonly handle: number }
interface Contacts<V> {
  numContacts(): number
  contactImpulse(i: number): number
  normal(): V
  numSolverContacts(): number
  solverContactPoint(i: number): V | null
}

export function finite(n: number): number {
  if (!Number.isFinite(n) || !Number.isFinite(Math.fround(n))) throw new RangeError("Expected a finite coordinate")
  return n
}

export function gather(solver: Lookup, visit: (add: (c: Collider) => boolean) => void) {
  const found: Entity.Ref[] = []
  visit(c => {
    found.push(solver.colliders.get(c.handle)!.entity)
    return true
  })
  return Object.freeze(found.sort(compare))
}

export function queryTools<V>(
  vector: (v: V, flipped?: boolean) => V,
  flags: { readonly EXCLUDE_SOLIDS: number; readonly EXCLUDE_SENSORS: number }
) {
  function filters({ colliders }: Lookup, { exclude, sensors, groups }: Physics.Filter = {}) {
    if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) {
      throw new RangeError("Invalid collision groups")
    }
    const mask = sensors === "only" ? flags.EXCLUDE_SOLIDS
      : sensors === "exclude" ? flags.EXCLUDE_SENSORS : undefined
    const include = exclude && ((c: Collider) => compare(colliders.get(c.handle)!.entity, exclude) !== 0)
    return [mask, groups, undefined, undefined, include] as const
  }

  function hit(solver: Lookup, collider: Collider, distance: number, point: V, normal: V): Option.Option<Physics.Hit<V>> {
    const link = solver.colliders.get(collider.handle)!
    return Option.some(freeze({
      entity: link.entity, sensor: !!link.config.sensor, point: vector(point), normal: vector(normal), distance
    }))
  }

  /** `rebuild` finds the points of a manifold that Rapier has left without solver contacts. `a` is its first shape. */
  function manifolds<W, B extends Material, M extends Contacts<V>>(
    read: () => Live<W, B>,
    visit: (world: W, a: number, b: number, f: (m: M, flipped: boolean) => void) => void,
    rebuild?: (world: W, a: Binding<B>, b: Binding<B>, m: M) => readonly V[]
  ) {
    let byIndex: Map<number, Binding<B>> | undefined
    return (a: Entity.Ref, b: Entity.Ref): readonly Physics.Manifold<V>[] => {
      const { world, colliders } = read()
      byIndex ??= new Map(Array.from(colliders.values(), link => [link.entity.index, link]))
      const left = byIndex.get(a.index)
      const right = byIndex.get(b.index)
      if (!left || !right || left === right || compare(a, left.entity) || compare(b, right.entity) ||
          left.config.sensor || right.config.sensor) return Object.freeze([])
      const result: Physics.Manifold<V>[] = []
      visit(world, left.collider, right.collider, (m, flipped) => {
        if (!m.numContacts()) return
        const n = m.normal()
        const normal = vector(n, flipped)
        let impulse = 0
        const points: V[] = []
        for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i)
        for (let i = 0; i < m.numSolverContacts(); i++) {
          const point = m.solverContactPoint(i)
          if (point) points.push(vector(point))
        }
        if (!m.numSolverContacts() && rebuild) {
          points.push(...rebuild(world, flipped ? right : left, flipped ? left : right, m))
        }
        result.push({ normal, impulse, points })
      })
      return freeze(result)
    }
  }
  return { filters, hit, manifolds }
}
