import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as Bounds2 from "../math/Bounds2.js"
import * as Vec2 from "../math/Vec2.js"
import { finite } from "../math/internal.js"
import * as Spatial2D from "../spatial/Spatial2D.js"
import { decode, register, registered } from "./surface.js"

type Point = Vec2.Vec2
type Polygon = readonly Point[]
export interface Mesh {
  readonly _tag: "Mesh"
  readonly polygons: readonly Polygon[]
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const side = (a: Point, b: Point, p: Point) =>
  finite((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
const next = (points: Polygon, i: number) => points[(i + 1) % points.length]!

function polygon(input: Polygon) {
  const face = Array.from(input, p => Vec2.make(p.x, p.y))
  if (face.length < 3) throw new RangeError("A face needs at least three vertices")
  if (side(face[0]!, face[1]!, face[2]!) < 0) face.reverse()
  for (const [i, a] of face.entries()) {
    const b = next(face, i)
    for (const p of face) {
      if (p !== a && p !== b && side(a, b, p) <= 0) {
        throw new RangeError("Expected a strictly convex face with distinct vertices in perimeter order")
      }
    }
  }
  return Object.freeze(face)
}

function center(face: Polygon) {
  let x = 0, y = 0
  for (const p of face) {
    x += p.x / face.length
    y += p.y / face.length
  }
  return Vec2.make(x, y)
}

function bounds(face: Polygon) {
  let x = Infinity, y = Infinity, u = -Infinity, v = -Infinity
  for (const p of face) {
    x = Math.min(x, p.x)
    y = Math.min(y, p.y)
    u = Math.max(u, p.x)
    v = Math.max(v, p.y)
  }
  return Bounds2.make(Vec2.make(x, y), Vec2.make(u, v))
}

// Convex interiors are disjoint if an edge of either face separates them.
const separates = (a: Polygon, b: Polygon) =>
  a.some((p, i) => b.every(q => side(p, next(a, i), q) <= 0))

interface Portal {
  readonly left: Point
  readonly right: Point
}

// Pull a taut string through the corridor. If one edge crosses the opposite
// side of the funnel, that opposite corner becomes the next waypoint.
function pull(from: Point, to: Point, portals: readonly Portal[]): [Point, ...Point[]] {
  const path: [Point, ...Point[]] = [from]
  function append(point: Point) {
    const last = path[path.length - 1]!
    if (same(last, point)) return
    const prior = path[path.length - 2]
    if (prior && side(prior, last, point) === 0 &&
        Vec2.dot(Vec2.subtract(last, prior), Vec2.subtract(point, last)) >= 0) path.pop()
    path.push(point)
  }
  let apex = from, left = from, right = from
  let l = 0, r = 0
  for (let i = 0; i <= portals.length; i++) {
    const a = portals[i]?.left ?? to, b = portals[i]?.right ?? to
    if (side(apex, right, b) >= 0) {
      if (same(apex, right) || side(apex, left, b) < 0) {
        right = b
        r = i
      } else {
        append(left)
        apex = right = left
        i = r = l
        continue
      }
    }
    if (side(apex, left, a) <= 0) {
      if (same(apex, left) || side(apex, right, a) > 0) {
        left = a
        l = i
      } else {
        append(right)
        apex = left = right
        i = l = r
      }
    }
  }
  append(to)
  return path
}

/** Connect convex faces along complete shared edges. Vertex order may use either winding. */
export function mesh(input: readonly Polygon[]): Mesh {
  if (input.length === 0) throw new RangeError("Expected a nonempty mesh")
  const polygons = Object.freeze(Array.from(input, polygon))
  const centers = polygons.map(center)
  const entries = polygons.map((face, index) => ({ entity: { index, generation: 1 }, bounds: bounds(face) }))
  const index = Spatial2D.bvh(entries)
  const links = polygons.map(() => new Map<number, Portal>())
  const edges = new Map<string, number>()
  const key = (a: Point, b: Point) => [a.x, a.y, b.x, b.y].join(",")
  for (const [id, face] of polygons.entries()) {
    for (const other of index.overlap(entries[id]!.bounds)) {
      if (other.index >= id) break
      const neighbor = polygons[other.index]!
      if (!separates(face, neighbor) && !separates(neighbor, face)) throw new RangeError("Overlapping mesh faces")
    }
    for (const [i, a] of face.entries()) {
      const b = next(face, i)
      if (edges.has(key(a, b))) throw new RangeError("A mesh edge can have only one face on each side")
      const other = edges.get(key(b, a))
      if (other !== undefined) {
        links[id]!.set(other, { left: b, right: a })
        links[other]!.set(id, { left: a, right: b })
      }
      edges.set(key(a, b), id)
    }
  }

  const distance = (a: number, b: number) => finite(Vec2.distance(centers[a]!, centers[b]!))
  return register<Mesh>({ _tag: "Mesh", polygons }, {
    size: polygons.length,
    point: id => centers[id]!,
    locate(p) {
      for (const { index: id } of index.overlap(Bounds2.point(p))) {
        const face = polygons[id]!
        if (face.every((a, i) => side(a, next(face, i), p) >= 0)) return id
      }
      return -1
    },
    estimate: distance,
    visit(id, add) {
      for (const neighbor of links[id]!.keys()) add(neighbor, distance(id, neighbor))
    },
    route(ids, from, to) {
      const portals = ids.slice(1).map((id, i) => links[ids[i]!]!.get(id)!)
      const path = pull(from, to, portals)
      let cost = 0
      for (let i = 1; i < path.length; i++) cost += Vec2.distance(path[i - 1]!, path[i]!)
      return { path, cost: finite(cost) }
    }
  })
}

const wire = Schema.Struct({ _tag: Schema.Literal("Mesh"), polygons: Schema.Array(Schema.Array(Vec2.schema)) })
export const meshSchema = wire.pipe(Schema.decodeTo(registered<Mesh>("Mesh"), {
  decode: decode((data: typeof wire.Type) => mesh(data.polygons)),
  encode: SchemaGetter.transform((value: Mesh) => value)
}))
