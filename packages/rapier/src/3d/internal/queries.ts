import R from "@dimforge/rapier3d-compat"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Physics } from "arcadekit/physics"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import type { Live } from "../../internal/bodies.js"
import { finite, gather, queryTools } from "../../internal/queries.js"
import { character } from "../../internal/character.js"
import { geometry, hasParts, isField, type Binding } from "./bodies.js"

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

/** Move points from the space of one part of a body to the world. */
function placed(world: R.World, { collider, config: { shape } }: Binding, part: number) {
  const c = world.getCollider(collider)
  const at = c.translation(), turn = c.rotation()
  const { position = Vec3.zero, rotation = Quat.identity }: Partial<Shape.Part> =
    shape.kind === "compound" ? shape.parts[part]! : {}
  return (point: Physics3D.Vector) =>
    Vec3.add(at, Quat.rotate(turn, Vec3.add(position, Quat.rotate(rotation, point))))
}

/** Rapier solves the contacts of several parts together and does not say which ones. Find those that touch. */
function touching(world: R.World, a: Binding, b: Binding, m: R.TempContactManifold) {
  if (!hasParts(a.config) && !hasParts(b.config)) return []
  const first = placed(world, a, m.subshape1()), second = placed(world, b, m.subshape2())
  const normal = m.normal()
  // The same distance as for a pair without parts. A tilted box also lists the corners it has in the air.
  const reach = world.integrationParameters.normalizedPredictionDistance * world.lengthUnit
  const points: Physics3D.Vector[] = []
  for (let i = 0; i < m.numContacts(); i++) {
    const from = first(m.localContactPoint1(i)!), to = second(m.localContactPoint2(i)!)
    if (Vec3.dot(Vec3.subtract(to, from), normal) < reach) points.push(Vec3.lerp(from, to, 0.5))
  }
  return points
}

/** Whether a collider passes the group filter of a query, as Rapier decides it. */
const meets = (groups: number | undefined, other: number) =>
  groups === undefined || (!!((groups >>> 16) & other) && !!((other >>> 16) & groups))

/** Capture a snapshot key, never an escaping live Rapier object. */
export function queries(
  read: () => Live<R.World, Binding["config"]>
): Physics.Queries<Physics3D.Vector, Physics3D.Pose, Shape.Shape> {
  let fields: readonly Binding[] | undefined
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
    manifolds: manifolds(
      read, (world, a, b, visit) => world.contactPair(world.getCollider(a), world.getCollider(b), visit), touching
    ),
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
      const [mask, groups, , , include] = params
      const at = vector(pose), turn = rotation(pose), probe = geometry(validShape(shape))
      const asked = fields ??= Array.from(solver.colliders.values()).filter(link => isField(link.config))
      return gather(solver, add => {
        // Rapier finds a height field with a ball and with nothing else. Skip what it finds and ask each field instead.
        solver.world.intersectionsWithShape(at, turn, probe,
          c => isField(solver.colliders.get(c.handle)!.config) || add(c), ...params)
        if (mask === R.QueryFilterFlags.EXCLUDE_SOLIDS) return
        for (const { collider } of asked) {
          const c = solver.world.getCollider(collider)
          if (meets(groups, c.collisionGroups()) && (!include || include(c)) && c.contactShape(probe, at, turn, 0)) add(c)
        }
      })
    },
    point(point, filter) {
      const solver = read()
      const params = filters(solver, filter)
      return gather(solver, add => solver.world.intersectionsWithPoint(vector(point), add, ...params))
    }
  }
}
