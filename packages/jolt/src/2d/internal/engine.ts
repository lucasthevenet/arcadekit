import * as Schema from "effect/Schema"
import { type Quat, Vec2, Vec3 } from "arcadekit/math"
import { Body, type Joint, type Physics2D, Shape } from "arcadekit/physics/2d"
import type { Joint as Joint3 } from "arcadekit/physics/3d"
import { open } from "../../internal/engine.js"
import type { Words } from "../../internal/native.js"
import type { Space } from "../../internal/space.js"
import { massOf, parts } from "./outline.js"

interface Types {
  readonly settings: Physics2D.Settings
  readonly shape: Shape.Shape
  readonly solid: Shape.Shape
  readonly body: Body.Definition
  readonly row: Physics2D.Row
  readonly vector: Physics2D.Vector
  readonly pose: Physics2D.Pose
}

function unknown(kind: never): never {
  throw new TypeError(`Jolt does not know ${JSON.stringify(kind)}`)
}

const cut = new WeakMap<object, ReturnType<typeof parts>>()

/**
 * Prisms, spheres and capsules around z = 0. A prism is as deep as it is thin, twice. Two that only touch then come apart
 * sooner in the plane than out of it. For two that cross, `flatten` in `native/flat.h` finds the way.

 */
function write(words: Words, shape: Shape.Shape): void {
  switch (shape.kind) {
    case "circle": return void words.u(0).f(shape.radius)
    case "box": return void words.u(1).f(shape.width / 2, shape.height / 2, Math.min(shape.width, shape.height))
    case "capsule": return void words.u(2).f(shape.length / 2, shape.radius)
    case "polygon": {
      let pieces = cut.get(shape.points)
      if (!pieces) cut.set(shape.points, pieces = parts(shape.points))
      const size = (of: "x" | "y") => {
        let low = Infinity, high = -Infinity
        for (const { [of]: n } of shape.points) {
          low = Math.min(low, n)
          high = Math.max(high, n)
        }
        return high - low
      }
      words.u(8).f(Math.min(size("x"), size("y"))).u(pieces.length)
      for (const piece of pieces) {
        words.u(piece.length)
        for (const { x, y } of piece) words.f(x, y)
      }
      return
    }
    default: return unknown(shape)
  }
}

function mass(shape: Shape.Shape): { readonly mass: number; readonly inertia: number } {
  switch (shape.kind) {
    case "circle": {
      const mass = Math.PI * shape.radius * shape.radius
      return { mass, inertia: mass * shape.radius * shape.radius / 2 }
    }
    case "box": {
      const mass = shape.width * shape.height
      return { mass, inertia: mass * (shape.width * shape.width + shape.height * shape.height) / 12 }
    }
    case "capsule": {
      const { length: l, radius: r } = shape, middle = 2 * r * l, ends = Math.PI * r * r, half = l / 2
      return {
        mass: middle + ends,
        inertia: middle * (4 * r * r + l * l) / 12 + ends * (r * r / 2 + half * half + 2 * half * (4 * r / (3 * Math.PI)))
      }
    }
    case "polygon": return massOf(shape.points)
    default: return unknown(shape)
  }
}

const place = ({ x, y }: Vec2.Vec2): Vec3.Vec3 => ({ x, y, z: 0 })
/** `Math.sin` would differ between browsers. */
function around(angle: number): Quat.Quat {
  if (!Number.isFinite(angle)) throw new RangeError("Expected a finite angle")
  const { x, y } = Vec2.fromAngle(angle / 2)
  return { x: 0, y: 0, z: y, w: x }
}

function joint(j: Joint.Definition): Joint3.Definition {
  const ends = { parentAnchor: place(j.parentAnchor ?? Vec2.zero), anchor: place(j.anchor ?? Vec2.zero) }
  switch (j.kind) {
    case "fixed": return { ...j, ...ends, rotation: around(j.rotation ?? 0) }
    case "revolute": return { ...j, ...ends, axis: { x: 0, y: 0, z: 1 } }
    case "prismatic": return { ...j, ...ends, axis: place(j.axis) }
    case "rope": case "spring": return { ...j, ...ends }
    default: return unknown(j)
  }
}

const space: Space<Types> = {
  version: "jolt2d/5.6.0/1",
  flat: true,
  world: ({ gravity }) => ({ gravity: place(gravity), lengthUnit: 1 }),
  checkBody: Schema.decodeUnknownSync(Body.schema),
  checkSolid: Schema.decodeUnknownSync(Shape.schema, { onExcessProperty: "error" }),
  write, mass, joint, place,
  hollow: () => false,
  vector: ({ x, y }) => ({ x, y }),
  rotation: ({ angle = 0 }) => around(angle),
  start: ({ pose, velocity: v }) => ({ position: place(pose), rotation: around(pose.angle), linear: place(v), angular: { x: 0, y: 0, z: v.angular } }),
  pushed: ({ impulse: j }) => !!(j.x || j.y || j.angular),
  send: (words, { pose: p, velocity: v, impulse: j, pace = 1 }) => void words.f(p.x, p.y, p.angle, v.x, v.y, v.angular, j.x, j.y, j.angular, pace),
  size: 6,
  receive({ pose, velocity, impulse }, from, at) {
    pose.x = from[at++]!
    pose.y = from[at++]!
    pose.angle = from[at++]!
    velocity.x = from[at++]!
    velocity.y = from[at++]!
    velocity.angular = from[at++]!
    impulse.x = impulse.y = impulse.angular = 0
  }
}

export const start = () => open(space)
