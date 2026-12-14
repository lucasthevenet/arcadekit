import R from "@dimforge/rapier2d-compat"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Ref } from "../../ecs/Entity.js"
import { freeze } from "../../internal/data.js"
import type { Filter, Frame, Hit, Manifold, Vector } from "../Physics2D.js"
import * as Shape from "../Shape.js"
import { geometry, type Binding } from "./bodies.js"
import { compare } from "./contacts.js"

export interface Solver {
  readonly world: R.World
  readonly colliders: ReadonlyMap<number, Binding>
}

const validShape = Schema.decodeUnknownSync(Shape.schema, { onExcessProperty: "error" })

function finite(n: number): number {
  if (!Number.isFinite(n) || !Number.isFinite(Math.fround(n))) throw new RangeError("Expected a finite coordinate")
  return n
}

const vector = (v: Vector): Vector => ({ x: finite(v.x), y: finite(v.y) })

function unit(v: Vector, distance: number) {
  const norm = Math.hypot(finite(v.x), finite(v.y))
  if (!norm || finite(distance) < 0) throw new RangeError("Expected a direction and a nonnegative distance")
  return { x: v.x / norm, y: v.y / norm }
}

function filters({ colliders }: Solver, { exclude, sensors, groups }: Filter = {}) {
  if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) {
    throw new RangeError("Invalid collision groups")
  }
  const flags = sensors === "only" ? R.QueryFilterFlags.EXCLUDE_SOLIDS
    : sensors === "exclude" ? R.QueryFilterFlags.EXCLUDE_SENSORS : undefined
  const include = exclude && ((c: R.Collider) => compare(colliders.get(c.handle)!.entity, exclude) !== 0)
  return [flags, groups, undefined, undefined, include] as const
}

function hit(solver: Solver, collider: R.Collider, distance: number, point: Vector, normal: Vector): Option.Option<Hit> {
  const link = solver.colliders.get(collider.handle)!
  return Option.some(freeze({
    entity: link.entity, sensor: !!link.config.sensor, point: vector(point), normal: vector(normal), distance
  }))
}

function gather(solver: Solver, visit: (add: (c: R.Collider) => boolean) => void) {
  const found: Ref[] = []
  visit(c => {
    found.push(solver.colliders.get(c.handle)!.entity)
    return true
  })
  return Object.freeze(found.sort(compare))
}

/** Capture a snapshot key, never an escaping live Rapier object. */
export function queries(read: () => Solver): Omit<Frame, "contacts"> {
  let byIndex: Map<number, Binding> | undefined
  return {
    manifolds(a, b) {
      const { world, colliders } = read()
      byIndex ??= new Map(Array.from(colliders.values(), link => [link.entity.index, link]))
      const left = byIndex.get(a.index)
      const right = byIndex.get(b.index)
      if (!left || !right || left === right || compare(a, left.entity) || compare(b, right.entity) ||
          left.config.sensor || right.config.sensor) return Object.freeze([])
      const result: Manifold[] = []
      world.contactPair(world.getCollider(left.collider), world.getCollider(right.collider), (m, flipped) => {
        if (!m.numContacts()) return
        const n = m.normal()
        const normal = flipped ? { x: -n.x, y: -n.y } : vector(n)
        let impulse = 0
        const points: Vector[] = []
        for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i)
        for (let i = 0; i < m.numSolverContacts(); i++) {
          const point = m.solverContactPoint(i)
          if (point) points.push(vector(point))
        }
        result.push({ normal, impulse, points })
      })
      return freeze(result)
    },
    raycast(origin, direction, distance, filter) {
      const solver = read()
      const ray = new R.Ray(vector(origin), unit(direction, distance))
      const h = solver.world.castRayAndGetNormal(ray, distance, true, ...filters(solver, filter))
      return h ? hit(solver, h.collider, h.timeOfImpact, ray.pointAt(h.timeOfImpact), h.normal) : Option.none()
    },
    castShape(shape, pose, direction, distance, filter) {
      const solver = read()
      const h = solver.world.castShape(vector(pose), finite(pose.angle ?? 0), unit(direction, distance),
        geometry(validShape(shape)), 0, distance, true, ...filters(solver, filter))
      return h ? hit(solver, h.collider, h.time_of_impact, h.witness1, h.normal1) : Option.none()
    },
    overlap(shape, pose, filter) {
      const solver = read()
      const params = filters(solver, filter)
      return gather(solver, add => solver.world.intersectionsWithShape(
        vector(pose), finite(pose.angle ?? 0), geometry(validShape(shape)), add, ...params
      ))
    },
    point(point, filter) {
      const solver = read()
      const params = filters(solver, filter)
      return gather(solver, add => solver.world.intersectionsWithPoint(vector(point), add, ...params))
    }
  }
}
