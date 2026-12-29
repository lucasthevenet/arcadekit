import { Quat, Vec3 } from "arcadekit/math"
import { Shape } from "arcadekit/physics/3d"
import type { Native, Words } from "./native.js"

/** JSON has no -0, and the bytes of the solver do. A peer that joins would differ. */
export const xyz = ({ x, y, z }: Vec3.Vec3) => [x + 0, y + 0, z + 0] as const
export const xyzw = ({ x, y, z, w }: Quat.Quat) => [x + 0, y + 0, z + 0, w + 0] as const

/** Whether a shape has no inside. */
export const isSurface = (shape: Shape.Shape): shape is Shape.Surface => shape.kind === "mesh" || shape.kind === "heightfield"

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
    case "heightfield":
      return void words.u(8, shape.columns, shape.rows).f(shape.cell, shape.step).all(Shape.heights(shape))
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

export function build(native: Native, shape: Shape.Shape): number {
  write(native.words, shape)
  native.send()
  const id = native.shape()
  if (id === 0) throw new TypeError(`Jolt cannot make this ${shape.kind}`)
  return id
}

/** Native shapes that live as long as a body has them, so all worlds of a match share one mesh. */
export class Shapes {
  private readonly made = new Map<Shape.Shape, { readonly id: number; users: number }>()
  constructor(private readonly native: Native) {}

  take(shape: Shape.Shape): number {
    let entry = this.made.get(shape)
    if (!entry) this.made.set(shape, entry = { id: build(this.native, shape), users: 0 })
    entry.users++
    return entry.id
  }
  leave(shape: Shape.Shape) {
    const entry = this.made.get(shape)!
    if (--entry.users > 0) return
    this.made.delete(shape)
    this.native.unshape(entry.id)
  }
}
