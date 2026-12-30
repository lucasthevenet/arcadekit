import * as Arr from "effect/Array"
import * as Option from "effect/Option"
import type { Entity } from "arcadekit/ecs"
import { Scalar, Vec3 } from "arcadekit/math"
import type { Physics } from "arcadekit/physics"
import { freeze } from "arcadekit/Utils"
import { compare } from "./contacts.js"
import { type Native, xyz, xyzw } from "./native.js"
import { build } from "./shapes.js"
import type { Space, Types } from "./space.js"
import type { World } from "./world.js"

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
const all = ({ x, y, z }: Vec3.Vec3): Vec3.Vec3 => ({ x: finite(x) + 0, y: finite(y) + 0, z: finite(z) + 0 })
function unit(v: Vec3.Vec3, distance: number) {
  const direction = Vec3.normalize(all(v))
  if (direction === Vec3.zero || finite(distance) < 0) throw new RangeError("Expected a direction and a nonnegative distance")
  return direction
}

function groupsOf(groups: number | undefined, message: string) {
  if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) throw new RangeError(message)
  return groups
}
const sensing = { include: 0, exclude: 1, only: 2 } as const

/** The queries of one snapshot. `read` returns its world, which another snapshot may have taken in between. */
export function queries<T extends Types>(native: Native, space: Space<T>, read: () => World<T>): Physics.Queries<T["vector"], T["pose"], T["solid"]> {
  const { words } = native
  type Vector = T["vector"]
  const vector = (x: number, y: number, z: number): Vector => space.vector(all({ x, y, z }))
  const place = (v: Vector) => xyz(all(space.place(v)))
  const toward = (v: Vector, distance: number) => xyz(unit(space.place(v), distance))
  /** Every pose has the coordinates of a point. */
  const posed = (pose: T["pose"]) => [...place(pose), ...xyzw(space.rotation(pose))]
  /** The entity's body, if it is the same entity still. */
  const find = (world: World<T>, entity: Entity.Ref) => {
    const link = world.links.get(entity.index)
    return link && compare(link.entity, entity) === 0 ? link : undefined
  }
  const named = (world: World<T>, id: number) => world.links.get(id % 0x80_0000)!
  function filter(world: World<T>, { exclude = [], sensors = "include", groups }: Physics.Filter = {}) {
    groupsOf(groups, "Invalid collision groups")
    const left = Arr.ensure(exclude).flatMap(ref => find(world, ref)?.body ?? [])
    words.u(...left)
    native.send()
    native.filter(sensing[sensors], groups === undefined ? 0 : 1, groups ?? 0, left.length)
  }
  function withShape<A>(shape: T["solid"], use: (id: number) => A): A {
    const id = build(native, space, space.checkSolid(shape))
    try {
      return use(id)
    } finally {
      native.unshape(id)
    }
  }
  function hit(world: World<T>, found: number): Option.Option<Physics.Hit<Vector>> {
    if (!found) return Option.none()
    const [, distance, x, y, z, nx, ny, nz] = native.floats(8) as unknown as readonly [number, number, number, number, number, number, number, number]
    const { entity, config } = named(world, native.integers(1)[0]!)
    return Option.some(freeze({
      entity, sensor: !!config.sensor, point: vector(x, y, z), normal: vector(nx, ny, nz), distance
    }))
  }
  const list = (world: World<T>, count: number) =>
    Object.freeze(Array.from(native.integers(count), id => named(world, id).entity).sort(compare))

  return {
    raycast(origin, direction, distance, options) {
      const from = place(origin), way = toward(direction, distance), world = read()
      filter(world, options)
      words.f(...from, ...way, distance)
      native.send()
      return hit(world, native.castRay(world.pointer))
    },
    castShape(shape, pose, direction, distance, options) {
      const at = [...posed(pose), ...toward(direction, distance), distance], world = read()
      return withShape(shape, id => {
        filter(world, options)
        words.f(...at)
        native.send()
        return hit(world, native.castShape(world.pointer, id))
      })
    },
    overlap(shape, pose, options) {
      const at = posed(pose), world = read()
      return withShape(shape, id => {
        filter(world, options)
        words.f(...at)
        native.send()
        return list(world, native.overlap(world.pointer, id))
      })
    },
    point(point, options) {
      const at = place(point), world = read()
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
        const read = (from: number) => vector(out[from]!, out[from + 1]!, out[from + 2]!)
        result.push({
          normal: read(at), impulse: out[at + 3]!,
          points: Array.from({ length: points }, (_, i) => read(at + 5 + i * 3))
        })
        at += 5 + points * 3
      }
      return freeze(result)
    },
    moveCharacter(entity, desired, options = {}): Option.Option<Physics.CharacterMotion<Vector>> {
      const world = read(), body = find(world, entity)
      if (!body) return Option.none()
      if (body.config.kind !== "kinematic") throw new TypeError("Character motion requires a kinematic body")
      if (space.hollow(body.config.shape)) {
        throw new TypeError("A mesh is a surface without an inside, so it cannot slide. Give the body a hull, or a compound of hulls")
      }
      const {
        offset = 0.01, up, slide = true, snap, maxSlope = Math.PI / 4, minSlide = Math.PI / 4, step,
        groups = body.config.groups, exclude = []
      } = options
      groupsOf(groups, "Invalid character groups")
      const numbers = [
        ...place(desired), ...up ? toward(up, 1) : [0, 1, 0], positive(offset),
        snap === undefined ? 0 : positive(snap), step ? positive(step.height) : 0, step ? positive(step.width) : 0,
        Scalar.cos(slope(maxSlope)), Scalar.cos(slope(minSlide)), world.settings.substeps
      ]
      filter(world, { exclude: [entity, ...Arr.ensure(exclude)], sensors: "exclude", ...groups !== undefined && { groups } })
      words.f(...numbers)
      native.send()
      const count = native.move(world.pointer, body.body, (slide ? 1 : 0) | (step?.includeDynamic ? 2 : 0))
      const out = native.floats(4 + count * 7), ids = native.integers(4 + count * 7)
      const at = (from: number) => vector(out[from]!, out[from + 1]!, out[from + 2]!)
      return Option.some(freeze({
        movement: at(0), grounded: ids[3] === 1,
        collisions: Array.from({ length: count }, (_, i) => ({
          entity: named(world, ids[4 + i * 7]!).entity, normal: at(5 + i * 7), point: at(8 + i * 7)
        }))
      }))
    }
  }
}
