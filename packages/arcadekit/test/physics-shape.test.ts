import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import type { Vec2 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/2d"

const outline = (...points: readonly (readonly [number, number])[]): readonly Vec2.Vec2[] => points.map(([x, y]) => ({ x, y }))
const corner = outline([0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2])
const wheel = (count: number, radius = 1) => Array.from({ length: count }, (_, i) => ({
  x: radius * Math.cos(i / count * 2 * Math.PI), y: radius * Math.sin(i / count * 2 * Math.PI)
}))

describe("Shape.polygon", () => {
  it("keeps the points as they are, either way around, and frozen", () => {
    for (const points of [corner, corner.toReversed(), wheel(3), wheel(1024)]) {
      const shape = Shape.polygon(points)
      expect(shape).toEqual({ kind: "polygon", points })
      expect(shape.kind === "polygon" && Object.isFrozen(shape.points) && Object.isFrozen(shape.points[0])).toBe(true)
    }
    expect(Object.isFrozen(corner)).toBe(false)
  })

  it("comes back from JSON, in a body too", () => {
    const body = Body.dynamic({ shape: Shape.polygon(corner), density: 2 })
    expect(Schema.decodeUnknownSync(Body.schema)(JSON.parse(JSON.stringify(body)))).toEqual(body)
  })

  it("takes points on a straight side, and sides that almost meet", () => {
    Shape.polygon(outline([0, 0], [1, 0], [2, 0], [2, 2], [0, 2]))
    Shape.polygon(outline([0, 0], [4, 0], [4, 4], [2, 1e-3], [0, 4]))
  })

  it.each<[string, readonly Vec2.Vec2[], string]>([
    ["has too few points", outline([0, 0], [1, 0]), "A polygon has at least 3 points, and this one has 2"],
    ["has too many points", wheel(1500), "A polygon has at most 1,024 points, and this one has 1500. Cut it into several bodies"],
    ["is closed by hand", outline([0, 0], [1, 0], [1, 1], [0, 0]), "Points 3 and 0 of the polygon are the same. Leave one out"],
    ["has a point twice in 32 bits", outline([0, 0], [1, 0], [1 + 1e-9, 0], [1, 1]), "Points 1 and 2 of the polygon are the same. Leave one out"],
    ["crosses itself", outline([0, 0], [2, 2], [2, 0], [0, 2]),
      "The outline of the polygon crosses or touches itself, from point 0 to 1 and from point 2 to 3"],
    ["touches itself with a point", outline([0, 0], [4, 0], [4, 4], [2, 0], [0, 4]),
      "The outline of the polygon crosses or touches itself, from point 0 to 1 and from point 2 to 3"],
    ["crosses itself on the last side", outline([0, 0], [4, 0], [4, 4], [6, 5], [6, 2]),
      "The outline of the polygon crosses or touches itself, from point 1 to 2 and from point 4 to 0"],
    ["crosses itself between points far apart", wheel(40).map((_, i, all) => all[i === 9 ? 30 : i === 30 ? 9 : i]!),
      "The outline of the polygon crosses or touches itself, from point 8 to 9 and from point 30 to 31"],
    ["goes back on itself", outline([0, 0], [4, 0], [2, 0], [2, 3]), "The outline of the polygon turns back on itself at point 1"],
    ["is a line", outline([0, 0], [1, 1], [2, 2]), "The outline of the polygon turns back on itself at point 2"]
  ])("refuses an outline that %s", (_, points, message) => {
    expect(() => Shape.polygon(points)).toThrow(message)
    expect(() => Body.fixed({ shape: { kind: "polygon", points } })).toThrow(message)
  })

  it("refuses a point that is not a number in 32 bits", () => {
    for (const x of [NaN, Infinity, 1e39]) expect(() => Shape.polygon([{ x, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }])).toThrow()
  })
})
