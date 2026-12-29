import type { Shape } from "arcadekit/physics/2d"
import type { Native, Words } from "../../3d/internal/native.js"
import { massOf, parts } from "./outline.js"

const cut = new WeakMap<object, ReturnType<typeof parts>>()

/**
 * Prisms, spheres and capsules around z = 0. A prism is as deep as it is thin, twice: two of them always come apart sooner
 * in the plane than out of it.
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
        for (const p of shape.points) { low = Math.min(low, p[of]); high = Math.max(high, p[of]) }
        return high - low
      }
      words.u(8).f(Math.min(size("x"), size("y"))).u(pieces.length)
      for (const piece of pieces) {
        words.u(piece.length)
        for (const { x, y } of piece) words.f(x, y)
      }
      return
    }
    default: {
      const unknown: never = shape
      throw new TypeError(`Jolt has no shape ${JSON.stringify(unknown)}`)
    }
  }
}

/** At a density of one. The solids behind the shapes have other ones. */
export function mass(shape: Shape.Shape): { readonly mass: number; readonly inertia: number } {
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
