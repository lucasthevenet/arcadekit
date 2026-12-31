import * as Schema from "effect/Schema"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, type Joint, type Physics3D, Shape } from "arcadekit/physics/3d"
import { open } from "../../internal/engine.js"
import { type Words, xyz, xyzw } from "../../internal/native.js"
import type { Space } from "../../internal/space.js"

interface Types {
  readonly settings: Physics3D.Settings
  readonly shape: Shape.Shape
  readonly solid: Shape.Solid
  readonly body: Body.Definition
  readonly row: Physics3D.Row
  readonly vector: Physics3D.Vector
  readonly pose: Physics3D.Pose
}

function write(words: Words, shape: Shape.Shape): void {
  switch (shape.kind) {
    case "sphere": return void words.u(0).f(shape.radius)
    case "box": return void words.u(1).f(shape.width / 2, shape.height / 2, shape.depth / 2)
    case "capsule": return void words.u(2).f(shape.length / 2, shape.radius)
    case "cylinder": return void words.u(3).f(shape.height / 2, shape.radius)
    case "cone": return void words.u(4).f(shape.height / 2, shape.radius)
    case "hull":
      words.u(5, shape.points.length)
      for (const point of shape.points) words.f(...xyz(point))
      return
    case "mesh": {
      const { vertices, triangles } = Shape.read(shape)
      return void words.u(6, vertices.length / 3, triangles.length / 3).all(vertices).all(triangles)
    }
    case "compound":
      words.u(7, shape.parts.length)
      for (const { shape: part, position = Vec3.zero, rotation = Quat.identity } of shape.parts) {
        words.f(...xyz(position), ...xyzw(rotation))
        write(words, part)
      }
      return
    default: {
      const unknown: never = shape
      throw new TypeError(`Jolt has no shape ${JSON.stringify(unknown)}`)
    }
  }
}

/** Jolt needs a rotation with a length. `Body.rotation` throws for one without. */
function upright(pose: Body.Pose) {
  if (!(pose.qx || pose.qy || pose.qz || pose.qw)) Body.rotation(pose)
  return pose
}

const space: Space<Types> = {
  version: "jolt3d/5.6.0/4",
  flat: false,
  world: settings => settings,
  checkBody: Schema.decodeUnknownSync(Body.schema),
  checkSolid: Schema.decodeUnknownSync(Shape.solid, { onExcessProperty: "error" }),
  write,
  hollow: shape => shape.kind === "mesh",
  nameOf: shape => shape.kind === "mesh" ? shape["~arcadekit/Geometry"] : undefined,
  joint: (joint: Joint.Definition) => joint,
  place: vector => vector,
  vector: place => place,
  rotation: pose => "qw" in pose ? Body.rotation(pose) : Quat.normalize(pose.rotation ?? Quat.identity),
  start({ pose, velocity: v }) {
    const { qx, qy, qz, qw } = upright(pose)
    return { position: pose, rotation: { x: qx, y: qy, z: qz, w: qw }, linear: v, angular: { x: v.angularX, y: v.angularY, z: v.angularZ } }
  },
  pushed: ({ impulse: j }) => !!(j.x || j.y || j.z || j.angularX || j.angularY || j.angularZ),
  send(words, { pose: p, velocity: v, impulse: j, pace = 1 }) {
    upright(p)
    words.f(
      p.x, p.y, p.z, p.qx, p.qy, p.qz, p.qw, v.x, v.y, v.z, v.angularX, v.angularY, v.angularZ,
      j.x, j.y, j.z, j.angularX, j.angularY, j.angularZ, pace
    )
  },
  size: 13,
  receive({ pose, velocity, impulse }, from, at) {
    pose.x = from[at++]!
    pose.y = from[at++]!
    pose.z = from[at++]!
    pose.qx = from[at++]!
    pose.qy = from[at++]!
    pose.qz = from[at++]!
    pose.qw = from[at++]!
    velocity.x = from[at++]!
    velocity.y = from[at++]!
    velocity.z = from[at++]!
    velocity.angularX = from[at++]!
    velocity.angularY = from[at++]!
    velocity.angularZ = from[at++]!
    impulse.x = impulse.y = impulse.z = 0
    impulse.angularX = impulse.angularY = impulse.angularZ = 0
  }
}

export const start = () => open(space)
