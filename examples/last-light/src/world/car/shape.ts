import type { Flat } from "./block.ts"

/**
 * Seams, windows and mouldings are too fine for the mesh. The shader draws them from four edges each, sharp at any
 * distance. The number is stored with the shape and read back in car.wgsl.
 */
export const Style = { window: 0, hatch: 1, seam: 2, strip: 3, recess: 4, tone: 5, wood: 6 } as const

export interface Shape {
  /** Where to look for it: z and y on the flanks, x and y in front and behind, x and z on top. */
  readonly on: "side" | "front" | "back" | "top"
  readonly style: keyof typeof Style
  /** Four corners in order around the shape. */
  readonly corners: readonly [Flat, Flat, Flat, Flat]
  readonly round?: number
  /** Metres of trim around a window or a recess, or half the width of a seam. */
  readonly trim?: number
}

const shapeFloats = 16
export const sides = ["side", "front", "back", "top"] as const

/** The rectangle between two corners. */
export const plate = (a0: number, b0: number, a1: number, b1: number): Shape["corners"] => [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]

/** Each edge becomes the direction that leaves the shape and how far along it the edge lies. */
export function pack(shapes: readonly Shape[]) {
  const data = new Float32Array(shapes.length * shapeFloats)
  shapes.forEach(({ on, style, corners, round = 0.004, trim = 0.003 }, index) => {
    const area = corners.reduce((sum, [a, b], i) => {
      const [c, d] = corners[(i + 1) % 4]!
      return sum + a * d - b * c
    }, 0)
    const extra = [round, sides.indexOf(on), Style[style], trim]
    corners.forEach(([a, b], i) => {
      const [c, d] = corners[(i + 1) % 4]!
      const size = (Math.hypot(c - a, d - b) || 1) * Math.sign(area)
      const [nx, ny] = [(d - b) / size, (a - c) / size]
      data.set([nx, ny, nx * a + ny * b, extra[i]!], index * shapeFloats + i * 4)
    })
  })
  return data
}
