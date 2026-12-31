import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import type { Vec2, Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"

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

const block = (width: number, height: number, depth: number): readonly Vec3.Vec3[] =>
  [0, width].flatMap(x => [0, height].flatMap(y => [0, depth].map(z => ({ x, y, z }))))

describe("Shape.hull", () => {
  it("keeps the points as they are, frozen, also those inside", () => {
    const points = [...block(1, 1, 1), { x: 0.5, y: 0.5, z: 0.5 }]
    const shape = Space.Shape.hull(points)
    expect(shape).toEqual({ kind: "hull", points })
    expect(Object.isFrozen(shape.points) && Object.isFrozen(shape.points[0])).toBe(true)
    expect(Object.isFrozen(points)).toBe(false)
  })

  it("comes back from JSON, in a body and in a compound", () => {
    const hull = Space.Shape.hull(block(1, 2, 3))
    for (const shape of [hull, Space.Shape.compound([{ shape: hull, position: { x: 1, y: 0, z: 0 } }, { shape: Space.Shape.sphere(1) }])]) {
      const body = Space.Body.dynamic({ shape, density: 2 })
      expect(Schema.decodeUnknownSync(Space.Body.schema)(JSON.parse(JSON.stringify(body)))).toEqual(body)
    }
  })

  it("is thick enough or not, whatever its size and the order of its points are", () => {
    const disc = Array.from({ length: 32 }, (_, i) => ({ x: Math.cos(i * Math.PI / 16), y: 0, z: Math.sin(i * Math.PI / 16) }))
    const cone = (height: number) => [{ x: 0, y: height, z: 0 }, ...disc], half = Math.SQRT1_2
    const tilted = (points: readonly Vec3.Vec3[]) => points.map(({ x, y, z }) => ({ x: (x - y) * half + 3, y: (x + y) * half, z }))
    for (const size of [1e-3, 1, 1e4]) for (const lay of [(p: readonly Vec3.Vec3[]) => p, tilted]) {
      const hull = (points: readonly Vec3.Vec3[]) => Space.Shape.hull(lay(points).map(({ x, y, z }) => ({ x: x * size, y: y * size, z: z * size })))
      // Each is refused below 1/200 of its length, and taken from 1/100 on.
      for (const [thin, thick] of [[cone(0.0099), cone(0.021)], [block(1, 0.007, 1), block(1, 0.0142, 1)], [block(1, 0.0049, 0.0049), block(1, 0.0101, 0.0101)]] as const) {
        for (let from = 0; from < thin.length; from++) {
          const turned = (points: readonly Vec3.Vec3[]) => [...points.slice(from), ...points.slice(0, from)]
          expect(() => hull(turned(thin)), `from ${from}`).toThrow("A hull is at least 1/100 as thick as it is long")
          hull(turned(thick))
        }
      }
    }
  })

  it.each<[string, readonly Vec3.Vec3[], string]>([
    ["has too few points", block(1, 1, 1).slice(0, 3), "A hull has at least 4 points, and this one has 3"],
    ["has too many points", Array.from({ length: 300 }, (_, i) => ({ x: i, y: i * i, z: i % 7 })),
      "A hull has at most 256 points, and this one has 300. Take them from a simpler model"],
    ["is flat", block(1, 0, 1), "this one is thinner. For a plate or a beam use Shape.box"],
    ["is a line", [0, 1, 2, 3].map(x => ({ x, y: x, z: x })), "this one is thinner"],
    ["is one point", [0, 0, 0, 0].map(x => ({ x, y: 0, z: 0 })), "this one is thinner"],
    ["is flat in 32 bits", block(1e-6, 1e-6, 1e-6).map(({ x, y, z }) => ({ x, y: y + 1000, z })), "this one is thinner"]
  ])("refuses a hull that %s", (_, points, message) => {
    expect(() => Space.Shape.hull(points)).toThrow(message)
    expect(() => Space.Body.fixed({ shape: { kind: "hull", points } })).toThrow(message)
    expect(() => Space.Shape.compound([{ shape: { kind: "hull", points } }])).toThrow(message)
  })

  it("refuses a point that is not a number in 32 bits", () => {
    for (const x of [NaN, Infinity, 1e39]) expect(() => Space.Shape.hull([...block(1, 1, 1), { x, y: 0, z: 0 }])).toThrow()
  })
})

describe("Shape.mesh", () => {
  const corners = [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0.1, 1], halves = [0, 2, 1, 1, 2, 3]
  const mesh = Space.Shape.mesh({ vertices: corners, triangles: halves })

  it("gives back its numbers, of 32 bits, from lists and typed arrays", () => {
    const { vertices, triangles } = Space.Shape.read(mesh)
    expect(vertices).toEqual(Float32Array.from(corners))
    expect(triangles).toEqual(Uint32Array.from(halves))
    const wide = new Float32Array([9, ...corners])
    expect(Space.Shape.mesh({ vertices: wide.subarray(1), triangles: Uint16Array.from(halves) })).toEqual(mesh)
    vertices[0] = 5
    expect(Space.Shape.read(mesh).vertices[0]).toBe(0)
    expect(Object.isFrozen(mesh)).toBe(true)
  })

  it("has a name that only its numbers have, whatever array they come in", () => {
    const { "~arcadekit/Geometry": name, min, max } = mesh
    expect([min, max]).toEqual([{ x: 0, y: 0, z: 0 }, { x: 1, y: Math.fround(0.1), z: 1 }])
    expect(name).toMatch(/^[\w-]{22}$/)
    const nameOf = (vertices: ArrayLike<number>, triangles: ArrayLike<number>) => Space.Shape.mesh({ vertices, triangles })["~arcadekit/Geometry"]
    expect(nameOf(Float64Array.from(corners), Uint8Array.from(halves))).toBe(name)
    const others = [
      nameOf(corners.with(3, 1.0001), halves), nameOf(corners, halves.with(0, 1)), nameOf(corners, halves.slice(3)),
      nameOf([...corners, 0, 0, 0], halves)
    ]
    expect(new Set([name, ...others]).size).toBe(5)
  })

  it("goes into JSON as its name and its box, and needs its triangles to be a shape again", () => {
    const body = Space.Body.kinematic({ shape: mesh }), read = Schema.decodeUnknownSync(Space.Body.schema)
    const written = JSON.parse(JSON.stringify(body))
    expect(Object.keys(written.shape).toSorted()).toEqual(["kind", "max", "min", "~arcadekit/Geometry"])
    expect(read(body).shape).toBe(mesh)
    expect(read({ ...body, shape: { ...mesh } })).toEqual(body)
    const other = Space.Shape.mesh({ vertices: corners.map(n => -n), triangles: halves })
    for (const shape of [written.shape, { ...mesh, "~arcadekit/Geometry": other["~arcadekit/Geometry"] }, { kind: "mesh", ...Space.Shape.read(mesh) }]) {
      expect(() => read({ kind: "fixed", shape })).toThrow("Expected a mesh with its triangles. Make it with Shape.mesh")
      expect(() => Space.Shape.read(shape as Space.Shape.Mesh)).toThrow("This mesh has no triangles. Make it with Shape.mesh")
    }
    // What is wrong with another shape says nothing of meshes.
    expect(() => read({ kind: "fixed", shape: { kind: "sphere", radius: -1 } })).toThrow(/^(?![^]*mesh)/)
  })

  it.each<[string, readonly number[], readonly number[], string]>([
    ["has no vertices", [], halves, "A mesh has three numbers for each vertex, and this one has 0 in all"],
    ["has half a vertex", [...corners, 1], halves, "A mesh has three numbers for each vertex, and this one has 13 in all"],
    ["has no triangles", corners, [], "A mesh has three indices for each triangle, and this one has 0 in all"],
    ["has half a triangle", corners, [0, 1], "A mesh has three indices for each triangle, and this one has 2 in all"],
    ["names a vertex it lacks", corners, [0, 1, 2, 1, 2, 4], "Triangle 1 of the mesh names vertex 4, and there are 4"],
    ["names no vertex", corners, [0, 1, 2, 1, 2, -1], "Triangle 1 of the mesh names vertex -1, which is no index"],
    ["names half a vertex", corners, [0, 1.5, 2], "Triangle 0 of the mesh names vertex 1.5, which is no index"],
    ["has no number", [...corners.slice(0, 11), NaN], halves, "Vertex 3 of the mesh is not finite in 32 bits"],
    ["is too large", [1e39, ...corners.slice(1)], halves, "Vertex 0 of the mesh is not finite in 32 bits"]
  ])("refuses a mesh that %s", (_, vertices, triangles, message) => {
    expect(() => Space.Shape.mesh({ vertices, triangles })).toThrow(message)
  })

  it("is only for a body that stands or is moved, and notices nothing", () => {
    const read = Schema.decodeUnknownSync(Space.Body.schema)
    expect(() => read({ kind: "dynamic", shape: mesh })).toThrow("A mesh is a surface without an inside, so it has no mass")
    for (const kind of ["fixed", "kinematic"]) {
      expect(read({ kind, shape: mesh, sensor: false })).toEqual({ kind, shape: mesh, sensor: false })
      expect(() => read({ kind, shape: mesh, sensor: true })).toThrow("A mesh is a surface without an inside, so nothing can be in it")
    }
    expect(() => Schema.decodeUnknownSync(Space.Shape.schema)({ kind: "compound", parts: [{ shape: mesh }] })).toThrow()
  })
})
