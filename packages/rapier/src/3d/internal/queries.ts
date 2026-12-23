import R from "@dimforge/rapier3d-compat"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Physics } from "arcadekit/physics"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import type { Live } from "../../internal/bodies.js"
import { finite, gather, queryTools } from "../../internal/queries.js"
import { character } from "../../internal/character.js"
import { geometry, type Binding } from "./bodies.js"

const validShape = Schema.decodeUnknownSync(Shape.schema, { onExcessProperty: "error" })
const { filters, hit, manifolds } = queryTools(vector, R.QueryFilterFlags)

function vector(v: Physics3D.Vector, flipped = false): Physics3D.Vector {
  return flipped ? { x: -v.x, y: -v.y, z: -v.z } : { x: finite(v.x), y: finite(v.y), z: finite(v.z) }
}

function unit(v: Physics3D.Vector, distance: number) {
  const direction = Vec3.normalize(vector(v))
  if (direction === Vec3.zero || finite(distance) < 0) throw new RangeError("Expected a direction and a nonnegative distance")
  return direction
}

function rotation(pose: Physics3D.Pose) {
  return "qw" in pose ? Body.rotation(pose) : Quat.normalize(pose.rotation ?? Quat.identity)
}

/** Capture a snapshot key, never an escaping live Rapier object. */
export function queries(
  read: () => Live<R.World, Binding["config"]>
): Physics.Queries<Physics3D.Vector, Physics3D.Pose, Shape.Shape> {
  return {
    moveCharacter: character<Physics3D.Vector, R.Collider, R.World, Binding>(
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
      const h = solver.world.castShape(vector(pose), rotation(pose), unit(direction, distance),
        geometry(validShape(shape)), 0, distance, true, ...filters(solver, filter))
      return h ? hit(solver, h.collider, h.time_of_impact, h.witness1, h.normal1) : Option.none()
    },
    overlap(shape, pose, filter) {
      const solver = read()
      const params = filters(solver, filter)
      return gather(solver, add => solver.world.intersectionsWithShape(
        vector(pose), rotation(pose), geometry(validShape(shape)), add, ...params
      ))
    },
    point(point, filter) {
      const solver = read()
      const params = filters(solver, filter)
      return gather(solver, add => solver.world.intersectionsWithPoint(vector(point), add, ...params))
    }
  }
}
