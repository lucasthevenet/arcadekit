/**
 * The road, sampled at even steps and flattened into numbers a race can run on.
 *
 * A craft never has a position in the world. It has a `distance` along the road and an `offset` across it, and the
 * road says where that is. The rules stay two-dimensional while the road loops, banks and rolls, which costs the
 * simulation nothing. Every number here comes from plain arithmetic, so all machines build the same road.
 */
import { Scalar, Vec3 } from "arcadekit/math"
import type { Course, Knot, Stretch } from "./course.ts"

/** The road's own axes at one spot. They are perpendicular, and `forward` × `up` is `right`. */
export interface Frame {
  readonly position: Vec3.Vec3
  readonly forward: Vec3.Vec3
  readonly up: Vec3.Vec3
  readonly right: Vec3.Vec3
}

export interface Track {
  readonly course: Course
  /** Metres around one lap. */
  readonly length: number
  /** Metres between two samples. */
  readonly step: number
  readonly frames: readonly Frame[]
  /** How sharply the road bends, as 1 / radius in metres. Positive bends to the right. */
  readonly bend: Float64Array
  /** Metres from the centre line to either rail. */
  readonly half: Float64Array
  /** The racing line, as an offset: a string pulled tight through the corners. */
  readonly line: Float64Array
  /** The distance at a knot, which may lie between two. */
  readonly distanceOf: (knot: number) => number
}

const spacing = 4
const perKnot = 48
/** How far the road leans into a corner, in units of `up` per 1 / metre of bend. */
const banking = 130
/** The closest the racing line comes to a rail. */
const margin = 5

const wrapped = (index: number, count: number) => ((index % count) + count) % count

/** A closed Catmull-Rom curve through the values `pick` reads. */
function spline(count: number, pick: (index: number) => number) {
  return (at: number) => {
    const i = Math.floor(at), t = at - i
    const [a, b, c, d] = [pick(wrapped(i - 1, count)), pick(wrapped(i, count)), pick(wrapped(i + 1, count)), pick(wrapped(i + 2, count))] as const
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  }
}

/** Average every value with its neighbours, `rounds` times over. */
function smooth<A>(values: readonly A[], rounds: number, mix: (before: A, at: A, after: A) => A): readonly A[] {
  let result = values
  for (let round = 0; round < rounds; round++) {
    const now = result
    result = now.map((value, i) => mix(now[wrapped(i - 1, now.length)]!, value, now[wrapped(i + 1, now.length)]!))
  }
  return result
}

const average = (a: Vec3.Vec3, b: Vec3.Vec3, c: Vec3.Vec3) => Vec3.scale(Vec3.add(Vec3.add(a, c), Vec3.scale(b, 2)), 0.25)

/** The up a knot list asks for between two knots. A knot that asks for nothing gives way to a level road. */
function guide(knots: readonly Knot[], at: number) {
  const before = knots[Math.floor(at)]!, after = knots[(Math.floor(at) + 1) % knots.length]!
  const t = at - Math.floor(at)
  const weight = Scalar.lerp(before.up ? 1 : 0, after.up ? 1 : 0, t)
  const wanted = Vec3.lerp(before.up ?? after.up ?? Vec3.unitY, after.up ?? before.up ?? Vec3.unitY, t)
  return { up: Vec3.lerp(Vec3.unitY, wanted, weight), free: 1 - weight }
}

/** Walk the curve in small strides and note the knot every even step falls on. */
function resample(count: number, point: (knot: number) => Vec3.Vec3) {
  const travelled = [0]
  for (let i = 1; i <= count * perKnot; i++) {
    travelled.push(travelled[i - 1]! + Vec3.distance(point((i - 1) / perKnot), point(i / perKnot)))
  }
  const length = travelled.at(-1)!
  const samples = Math.round(length / spacing)
  const knots: number[] = []
  for (let stride = 0; knots.length < samples; ) {
    const target = knots.length * length / samples
    if (travelled[stride + 1]! < target) stride++
    else knots.push((stride + (target - travelled[stride]!) / (travelled[stride + 1]! - travelled[stride]!)) / perKnot)
  }
  const distanceOf = (knot: number) => {
    const at = knot * perKnot, i = Math.min(Math.floor(at), travelled.length - 2)
    return Scalar.lerp(travelled[i]!, travelled[i + 1]!, at - i)
  }
  return { length, knots, distanceOf }
}

/** Pull a string tight between the rails. Each round moves every point towards the middle of its neighbours. */
function tauten(frames: readonly Frame[], half: ArrayLike<number>) {
  const line = new Float64Array(frames.length)
  // Coarse strides first: they carry the shape of a whole corner across in a few rounds.
  for (const stride of [32, 16, 8, 4, 2, 1]) {
    for (let round = 0; round < 60; round++) {
      for (let i = 0; i < line.length; i++) {
        const a = wrapped(i - stride, line.length), b = wrapped(i + stride, line.length)
        const { position, right } = frames[i]!
        const middle = Vec3.scale(Vec3.add(
          Vec3.add(frames[a]!.position, Vec3.scale(frames[a]!.right, line[a]!)),
          Vec3.add(frames[b]!.position, Vec3.scale(frames[b]!.right, line[b]!))
        ), 0.5)
        const room = half[i]! - margin
        line[i] = Scalar.clamp(Vec3.dot(Vec3.subtract(middle, position), right), -room, room)
      }
    }
  }
  return line
}

export function build(course: Course): Track {
  const { knots: given } = course
  const curve = [
    spline(given.length, i => given[i]!.at.x), spline(given.length, i => given[i]!.at.y), spline(given.length, i => given[i]!.at.z)
  ] as const
  const { length, knots, distanceOf } = resample(given.length, at => Vec3.make(curve[0](at), curve[1](at), curve[2](at)))
  const count = knots.length, step = length / count
  const next = (i: number) => (i + 1) % count, last = (i: number) => (i + count - 1) % count

  const points = knots.map(at => Vec3.make(curve[0](at), curve[1](at), curve[2](at)))
  const headings = points.map((_, i) => Vec3.normalize(Vec3.subtract(points[next(i)]!, points[last(i)]!)))
  /** How the heading changes per metre. Its part along `right` is the bend. */
  const turning = smooth(
    headings.map((_, i) => Vec3.scale(Vec3.subtract(headings[next(i)]!, headings[last(i)]!), 0.5 / step)), 12, average
  )

  const ups = smooth(knots.map((at, i) => {
    const { up, free } = guide(given, at)
    const right = Vec3.normalize(Vec3.cross(headings[i]!, up))
    const lean = Scalar.clamp(Vec3.dot(turning[i]!, right) * banking, -0.9, 0.9) * free
    return Vec3.normalize(Vec3.add(Vec3.cross(right, headings[i]!), Vec3.scale(right, lean)))
  }), 16, average)
  const frames = points.map((position, i): Frame => {
    const forward = headings[i]!
    const right = Vec3.normalize(Vec3.cross(forward, ups[i]!))
    return { position, forward, right, up: Vec3.cross(right, forward) }
  })

  const width = spline(given.length, i => given[i]!.width)
  const half = Float64Array.from(knots, at => width(at) / 2)
  return {
    course, length, step, frames, half, distanceOf,
    bend: Float64Array.from(frames, ({ right }, i) => Vec3.dot(turning[i]!, right)),
    line: tauten(frames, half)
  }
}

/** Where a distance falls between two samples. Distances run on over the laps. */
function locate(track: Track, distance: number) {
  const count = track.frames.length
  const at = distance / track.step, floor = Math.floor(at)
  const i = wrapped(floor, count)
  return { i, j: (i + 1) % count, t: at - floor }
}

/** Read one of the road's columns, such as `track.bend`, at any distance. */
export function sample(track: Track, column: Float64Array, distance: number) {
  const { i, j, t } = locate(track, distance)
  return column[i]! + (column[j]! - column[i]!) * t
}

export function frameAt(track: Track, distance: number): Frame {
  const { i, j, t } = locate(track, distance)
  const a = track.frames[i]!, b = track.frames[j]!
  const forward = Vec3.normalize(Vec3.lerp(a.forward, b.forward, t))
  const right = Vec3.normalize(Vec3.cross(forward, Vec3.lerp(a.up, b.up, t)))
  return { position: Vec3.lerp(a.position, b.position, t), forward, right, up: Vec3.cross(right, forward) }
}

/** Leave the centre line: `offset` metres to the right and `height` metres off the road. */
export const lift = ({ position, right, up }: Frame, offset: number, height = 0) =>
  Vec3.add(position, Vec3.add(Vec3.scale(right, offset), Vec3.scale(up, height)))

/** Metres from one distance to another by the shorter way around, whatever laps they are on. */
export const gap = (track: Track, from: number, to: number) => Scalar.wrap(to - from, -track.length / 2, track.length / 2)

/** The metres a stretch covers. One that ends before it starts runs over the line. */
export function span(track: Track, [from, to]: Stretch) {
  const start = track.distanceOf(from), end = track.distanceOf(to)
  return { from: start, to: end > start ? end : end + track.length }
}
