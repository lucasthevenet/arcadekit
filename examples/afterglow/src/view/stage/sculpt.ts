/**
 * The road and the craft are built here, face by face, from code.
 *
 * A vertex carries its place, its normal and two notes for its material: `road`, where it lies on the surface, and
 * `mark`, one number for its face. On the road these are metres along and across, and how much a lamp shines.
 */
import { BufferGeometry, Float32BufferAttribute } from "three"
import { Vec3 } from "arcadekit/math"
import { frameAt, lift, sample, type Track } from "../../track/index.ts"

export interface Corner {
  readonly at: Vec3.Vec3
  readonly road?: readonly [along: number, across: number]
  /** Left out, the corner takes the normal of its face, which gives it a hard edge. */
  readonly normal?: Vec3.Vec3
}

/** Turn metres to the right, up and forward of some spot into a place. */
export type Put = (right: number, up: number, forward: number) => Vec3.Vec3

export class Sculpture {
  readonly #position: number[] = []
  readonly #normal: number[] = []
  readonly #road: number[] = []
  readonly #mark: number[] = []
  readonly #index: number[] = []

  /** A convex face, its corners counterclockwise as seen from outside. */
  face(corners: readonly Corner[], mark = 0) {
    const [a, b, c] = corners.map(({ at }) => at) as [Vec3.Vec3, Vec3.Vec3, Vec3.Vec3]
    const flat = Vec3.normalize(Vec3.cross(Vec3.subtract(b, a), Vec3.subtract(c, a)))
    const first = this.#mark.length
    for (const { at, normal = flat, road = [0, 0] } of corners) {
      this.#position.push(at.x, at.y, at.z)
      this.#normal.push(normal.x, normal.y, normal.z)
      this.#road.push(...road)
      this.#mark.push(mark)
    }
    for (let i = 2; i < corners.length; i++) this.#index.push(first, first + i - 1, first + i)
  }

  cast() {
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new Float32BufferAttribute(this.#position, 3))
    geometry.setAttribute("normal", new Float32BufferAttribute(this.#normal, 3))
    geometry.setAttribute("road", new Float32BufferAttribute(this.#road, 2))
    geometry.setAttribute("mark", new Float32BufferAttribute(this.#mark, 1))
    return geometry.setIndex(this.#index)
  }
}

/** A point of a cross-section: at a rail when `side` is -1 or 1, then `out` metres beyond it and `up` above the road. */
export type Edge = readonly [side: -1 | 0 | 1, out: number, up: number]

/**
 * Pull a cross-section along the road, one strip of faces for each pair of neighbouring edges.
 * Edges that run from left to right face up, and from right to left they face down. `middle` is what the strip calls
 * its own centre when it notes how far across a corner lies.
 */
export function extrude(
  target: Sculpture, track: Track, edges: readonly Edge[],
  { from = 0, to = track.length, mark = 0, middle = 0 }: {
    readonly from?: number; readonly to?: number; readonly mark?: number; readonly middle?: number
  } = {}
) {
  const steps = Math.max(1, Math.round((to - from) / track.step))
  const section = (step: number) => {
    const along = from + (to - from) * step / steps
    const frame = frameAt(track, along), half = sample(track, track.half, along)
    return edges.map(([side, out, up]): Corner => {
      const across = side * half + (side || 1) * out
      return { at: lift(frame, across, up), road: [along, across - middle] }
    })
  }
  let near = section(0)
  for (let step = 1; step <= steps; step++) {
    const far = section(step)
    for (let i = 1; i < edges.length; i++) target.face([near[i - 1]!, near[i]!, far[i]!, far[i - 1]!], mark)
    near = far
  }
}

/** The road's own axes at a distance. */
export function onRoad(track: Track, along: number): Put {
  const { position, right, up, forward } = frameAt(track, along)
  return (x, y, z) => Vec3.add(position, Vec3.add(Vec3.scale(right, x), Vec3.add(Vec3.scale(up, y), Vec3.scale(forward, z))))
}

export type Point = readonly [right: number, up: number]

/** A straight bar between two points of a plane across the road, `thick` in that plane and `deep` along the road. */
export function beam(
  target: Sculpture, put: Put, [ax, ay]: Point, [bx, by]: Point,
  { thick, deep, mark = 0, along = 0 }: { readonly thick: number; readonly deep: number; readonly mark?: number; readonly along?: number }
) {
  const length = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2)
  const nx = -(by - ay) / length * thick / 2, ny = (bx - ax) / length * thick / 2, z = deep / 2
  const corner = (x: number, y: number, forward: number): Corner => ({ at: put(x, y, forward), road: [along, x] })
  // The four corners of either end, in the same order.
  const [near, far] = [-z, z].map(forward => [
    corner(ax + nx, ay + ny, forward), corner(bx + nx, by + ny, forward), corner(bx - nx, by - ny, forward), corner(ax - nx, ay - ny, forward)
  ]) as [Corner[], Corner[]]
  target.face([near[3]!, near[2]!, near[1]!, near[0]!], mark)
  target.face(far, mark)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    target.face([near[i]!, near[j]!, far[j]!, far[i]!], mark)
  }
}

/** Bars from point to point. */
export function truss(target: Sculpture, put: Put, points: readonly Point[], options: Parameters<typeof beam>[4]) {
  for (let i = 1; i < points.length; i++) beam(target, put, points[i - 1]!, points[i]!, options)
}

/** One slice through a hull. It reaches `wide` to either side of its centre and `tall` above and below it. */
export interface Slice {
  readonly forward: number
  readonly right?: number
  readonly up: number
  readonly wide: number
  readonly tall: number
}

/**
 * Stretch a skin over slices, front to back, and let it catch the light as one smooth surface. A `square` of 2 gives
 * ovals, and more gives rounded boxes.
 */
export function loft(target: Sculpture, put: Put, slices: readonly Slice[], { sides = 20, square = 2.6, mark = 0 } = {}) {
  const origin = put(0, 0, 0)
  const rings = slices.map((slice, i) => {
    const before = slices[Math.max(0, i - 1)]!, after = slices[Math.min(slices.length - 1, i + 1)]!
    const taper = ((after.wide + after.tall) - (before.wide + before.tall)) / 2 / Math.max(0.01, before.forward - after.forward)
    return Array.from({ length: sides + 1 }, (_, side): Corner => {
      const angle = side / sides * 2 * Math.PI, cos = Math.cos(angle), sin = Math.sin(angle)
      const reach = (Math.abs(cos) ** square + Math.abs(sin) ** square) ** (-1 / square)
      const x = cos * reach * slice.wide, y = sin * reach * slice.tall
      const slope = put(cos * slice.tall, sin * slice.wide, taper * Math.min(slice.wide, slice.tall))
      return {
        at: put((slice.right ?? 0) + x, slice.up + y, slice.forward),
        normal: Vec3.normalize(Vec3.subtract(slope, origin)),
        road: [slice.forward, angle]
      }
    })
  })
  for (let i = 1; i < rings.length; i++) {
    const near = rings[i]!, far = rings[i - 1]!
    for (let side = 0; side < sides; side++) target.face([near[side]!, near[side + 1]!, far[side + 1]!, far[side]!], mark)
  }
}

/** A thin plate cut to an outline, given counterclockwise as seen from the side `put` calls up. */
export function plate(target: Sculpture, put: Put, outline: readonly (readonly [right: number, forward: number])[], thick: number, mark = 0) {
  const layer = (up: number) => outline.map(([x, z]): Corner => ({ at: put(x, up, z), road: [z, x] }))
  const top = layer(thick / 2), bottom = layer(-thick / 2)
  target.face(top, mark)
  target.face([...bottom].reverse(), mark)
  top.forEach((corner, i) => {
    const j = (i + 1) % top.length
    target.face([bottom[i]!, bottom[j]!, top[j]!, corner], mark)
  })
}
