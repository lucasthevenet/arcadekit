import R from "@dimforge/rapier2d-compat"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Physics } from "arcadekit/physics"
import { type Physics2D, Shape } from "arcadekit/physics/2d"
import type { Live } from "../../internal/bodies.js"
import { finite, gather, queryTools } from "../../internal/queries.js"
import { character } from "../../internal/character.js"
import { geometry, type Binding } from "./bodies.js"

const validShape = Schema.decodeUnknownSync(Shape.schema, { onExcessProperty: "error" })
const { filters, hit, manifolds } = queryTools(vector, R.QueryFilterFlags)

function vector(v: Physics2D.Vector, flipped = false): Physics2D.Vector {
  return flipped ? { x: -v.x, y: -v.y } : { x: finite(v.x), y: finite(v.y) }
}

function unit(v: Physics2D.Vector, distance: number) {
  const norm = Math.hypot(finite(v.x), finite(v.y))
  if (!norm || finite(distance) < 0) throw new RangeError("Expected a direction and a nonnegative distance")
  return { x: v.x / norm, y: v.y / norm }
}

/** Capture a snapshot key, never an escaping live Rapier object. */
export function queries(
  read: () => Live<R.World, Binding["config"]>
): Physics.Queries<Physics2D.Vector, Physics2D.Pose, Shape.Shape> {
  return {
    moveCharacter: character<Physics2D.Vector, R.Collider, R.World, Binding>(
      read, vector, unit, R.QueryFilterFlags.EXCLUDE_SENSORS, (world, handle, offset, run) => {
        const controller = world.createCharacterController(offset)
        try {
          return run(controller, world.getCollider(handle))
        } finally {
          world.removeCharacterController(controller)
        }
      }
    ),
    manifolds: manifolds(read, (world, a, b, visit) => world.contactPair(world.getCollider(a), world.getCollider(b), visit)),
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
