import * as Arr from "effect/Array"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Entity } from "arcadekit/ecs"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import type { Physics } from "arcadekit/physics"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import { freeze } from "arcadekit/Utils"
import { compare } from "./contacts.js"
import type { Native } from "./native.js"
import { build, isSurface, xyz, xyzw } from "./shapes.js"
import type { World } from "./world.js"

type Vector = Physics3D.Vector
const validShape = Schema.decodeUnknownSync(Shape.solid, { onExcessProperty: "error" })

function finite(n: number): number {
  if (!Number.isFinite(n) || !Number.isFinite(Math.fround(n))) throw new RangeError("Expected a finite coordinate")
  return n
}
function positive(n: number) {
  if (Math.fround(finite(n)) <= 0) throw new RangeError("Expected a positive distance")
  return n
}
function slope(n: number) {
  if (finite(n) < 0 || n > Math.PI / 2) throw new RangeError("Expected a slope between 0 and π/2")
  return n
}
const vector = ({ x, y, z }: Vector): Vector => ({ x: finite(x) + 0, y: finite(y) + 0, z: finite(z) + 0 })
function unit(v: Vector, distance: number) {
  const direction = Vec3.normalize(vector(v))
  if (direction === Vec3.zero || finite(distance) < 0) throw new RangeError("Expected a direction and a nonnegative distance")
  return direction
}
const rotation = (pose: Physics3D.Pose) => "qw" in pose ? Body.rotation(pose) : Quat.normalize(pose.rotation ?? Quat.identity)

function groupsOf(groups: number | undefined, message: string) {
  if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) throw new RangeError(message)
  return groups
}
const sensing = { include: 0, exclude: 1, only: 2 } as const

/** The queries of one snapshot. `read` returns its world, which another snapshot may have taken in between. */
export function queries(native: Native, read: () => World): Physics.Queries<Vector, Physics3D.Pose, Shape.Solid> {
  const { words } = native
  /** The entity's body, if it is the same entity still. */
  const find = (world: World, entity: Entity.Ref) => {
    const link = world.links.get(entity.index)
    return link && compare(link.entity, entity) === 0 ? link : undefined
  }
  const named = (world: World, id: number) => world.links.get(id % 0x80_0000)!
  function filter(world: World, { exclude = [], sensors = "include", groups }: Physics.Filter = {}) {
    groupsOf(groups, "Invalid collision groups")
    const left = Arr.ensure(exclude).flatMap(ref => find(world, ref)?.body ?? [])
    words.u(...left)
    native.send()
    native.filter(sensing[sensors], groups === undefined ? 0 : 1, groups ?? 0, left.length)
  }
  function withShape<A>(shape: Shape.Solid, use: (id: number) => A): A {
    const id = build(native, validShape(shape))
    try {
      return use(id)
    } finally {
      native.unshape(id)
    }
  }
  function hit(world: World, found: number): Option.Option<Physics.Hit<Vector>> {
    if (!found) return Option.none()
    const [, distance, x, y, z, nx, ny, nz] = native.floats(8) as unknown as readonly [number, number, number, number, number, number, number, number]
    const { entity, config } = named(world, native.integers(1)[0]!)
    return Option.some(freeze({
      entity, sensor: !!config.sensor, point: vector({ x, y, z }), normal: vector({ x: nx, y: ny, z: nz }), distance
    }))
  }
  const list = (world: World, count: number) =>
    Object.freeze(Array.from(native.integers(count), id => named(world, id).entity).sort(compare))

  return {
    raycast(origin, direction, distance, options) {
      const from = xyz(vector(origin)), way = xyz(unit(direction, distance)), world = read()
      filter(world, options)
      words.f(...from, ...way, distance)
      native.send()
      return hit(world, native.castRay(world.pointer))
    },
    castShape(shape, pose, direction, distance, options) {
      const at = [...xyz(vector(pose)), ...xyzw(rotation(pose)), ...xyz(unit(direction, distance)), distance], world = read()
      return withShape(shape, id => {
        filter(world, options)
        words.f(...at)
        native.send()
        return hit(world, native.castShape(world.pointer, id))
      })
    },
    overlap(shape, pose, options) {
      const at = [...xyz(vector(pose)), ...xyzw(rotation(pose))], world = read()
      return withShape(shape, id => {
        filter(world, options)
        words.f(...at)
        native.send()
        return list(world, native.overlap(world.pointer, id))
      })
    },
    point(point, options) {
      const at = xyz(vector(point)), world = read()
      filter(world, options)
      words.f(...at)
      native.send()
      return list(world, native.pointIn(world.pointer))
    },
    manifolds(a, b) {
      const world = read(), left = find(world, a), right = find(world, b)
      if (!left || !right || left === right || left.config.sensor || right.config.sensor) return Object.freeze([])
      const count = native.manifolds(world.pointer, left.body, right.body)
      const result: Physics.Manifold<Vector>[] = []
      for (let i = 0, at = 0; i < count; i++) {
        const points = native.integers(at + 5)[at + 4]!, out = native.floats(at + 5 + points * 3)
        const read = (from: number) => vector({ x: out[from]!, y: out[from + 1]!, z: out[from + 2]! })
        result.push({
          normal: read(at), impulse: out[at + 3]!,
          points: Array.from({ length: points }, (_, i) => read(at + 5 + i * 3))
        })
        at += 5 + points * 3
      }
      return freeze(result)
    },
    moveCharacter(entity, desired, options = {}): Option.Option<Physics3D.CharacterMotion> {
      const world = read(), body = find(world, entity)
      if (!body) return Option.none()
      if (body.config.kind !== "kinematic") throw new TypeError("Character motion requires a kinematic body")
      if (isSurface(body.config.shape)) {
        throw new TypeError(`A ${body.config.shape.kind} is a surface without an inside, so it cannot slide. Give the body a hull, or a compound of hulls`)
      }
      const {
        offset = 0.01, up, slide = true, snap, maxSlope = Math.PI / 4, minSlide = Math.PI / 4, step,
        groups = body.config.groups, exclude = []
      } = options
      groupsOf(groups, "Invalid character groups")
      const numbers = [
        ...xyz(vector(desired)), ...xyz(up ? unit(up, 1) : { x: 0, y: 1, z: 0 }), positive(offset),
        snap === undefined ? 0 : positive(snap), step ? positive(step.height) : 0, step ? positive(step.width) : 0,
        Scalar.cos(slope(maxSlope)), Scalar.cos(slope(minSlide)), world.settings.substeps
      ]
      filter(world, { exclude: [entity, ...Arr.ensure(exclude)], sensors: "exclude", ...groups !== undefined && { groups } })
      words.f(...numbers)
      native.send()
      const count = native.move(world.pointer, body.body, (slide ? 1 : 0) | (step?.includeDynamic ? 2 : 0))
      const out = native.floats(4 + count * 7), ids = native.integers(4 + count * 7)
      const at = (from: number) => vector({ x: out[from]!, y: out[from + 1]!, z: out[from + 2]! })
      return Option.some(freeze({
        movement: at(0), grounded: ids[3] === 1,
        collisions: Array.from({ length: count }, (_, i) => ({
          entity: named(world, ids[4 + i * 7]!).entity, normal: at(5 + i * 7), point: at(8 + i * 7)
        }))
      }))
    }
  }
}
