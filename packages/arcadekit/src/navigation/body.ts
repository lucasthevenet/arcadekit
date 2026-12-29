import { finite } from "../math/internal.js"
import * as Vec2 from "../math/Vec2.js"

type Point = Vec2.Vec2
type Rows = readonly (readonly number[])[]
type Path = [Point, ...Point[]]

// Equal lines differ in their last bits, and a unit may touch a wall. Without this slack it would stop at walls that it slides along.
const slack = 1 - 1e-9
const square = (value: number) => value * value
const cell = (value: number) => Math.floor(value + 0.5)
const costAt = (rows: Rows, { x, y }: Point) => rows[cell(y)]?.[cell(x)] ?? 0

/** The squared distance from a point to the square of a cell. */
export const gap = (p: Point, x: number, y: number) =>
  square(Math.max(Math.abs(p.x - x) - 0.5, 0)) + square(Math.max(Math.abs(p.y - y) - 0.5, 0))

/** Whether a disc on its way from a to b overlaps the square of a cell, or its center touches it. `reach` is its squared radius. */
export function hits(a: Point, b: Point, x: number, y: number, reach: number) {
  if (gap(a, x, y) < reach || gap(b, x, y) < reach) return true
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
  if (Math.abs(dx * (y - a.y) - dy * (x - a.x)) * slack <= (Math.abs(dx) + Math.abs(dy)) / 2 &&
      Math.max(a.x, b.x) >= x - 0.5 && Math.min(a.x, b.x) <= x + 0.5 &&
      Math.max(a.y, b.y) >= y - 0.5 && Math.min(a.y, b.y) <= y + 0.5) return true
  for (let v = y - 0.5; v <= y + 0.5; v++) for (let u = x - 0.5; u <= x + 0.5; u++) {
    const along = (u - a.x) * dx + (v - a.y) * dy
    if (along > 0 && along < length && square(dx * (v - a.y) - dy * (u - a.x)) < reach * length) return true
  }
  return false
}

/** Whether a disc has room all the way from a to b. The outside of the map is a wall. */
export function fits(rows: Rows, a: Point, b: Point, radius: number) {
  const reach = square(radius * slack), margin = radius + 0.5, edge = radius * slack - 0.5
  const right = rows[0]!.length - 1, bottom = rows.length - 1
  if (Math.min(a.x, b.x) < edge || Math.min(a.y, b.y) < edge ||
      Math.max(a.x, b.x) > right - edge || Math.max(a.y, b.y) > bottom - edge) return false
  if (a.y > b.y) [a, b] = [b, a]
  const dx = b.x - a.x, dy = b.y - a.y
  for (let y = Math.max(0, Math.ceil(a.y - margin)); y <= Math.min(bottom, b.y + margin); y++) {
    // The part of the line that is near enough to this row to matter. dx / dy can be infinite.
    const from = dy > 0 ? a.x + dx * ((Math.max(a.y, y - margin) - a.y) / dy) : a.x
    const to = dy > 0 ? a.x + dx * ((Math.min(b.y, y + margin) - a.y) / dy) : b.x
    const row = rows[y]!, last = Math.min(right, Math.ceil(Math.max(from, to) + margin))
    for (let x = Math.max(0, Math.floor(Math.min(from, to) - margin)); x <= last; x++) {
      if (row[x] === 0 && hits(a, b, x, y, reach)) return false
    }
  }
  return true
}

/** Length times the cost of the ground under a line. Infinity if a cell between its ends costs more than `most`. */
function ground(rows: Rows, a: Point, b: Point, most = Infinity) {
  if (a.y > b.y) [a, b] = [b, a]
  const dx = b.x - a.x, dy = b.y - a.y
  let sum = 0
  for (let y = cell(a.y); y <= cell(b.y); y++) {
    // Parts of the whole line, from 0 to 1.
    const first = dy > 0 ? Math.max(0, (y - 0.5 - a.y) / dy) : 0, last = dy > 0 ? Math.min(1, (y + 0.5 - a.y) / dy) : 1
    const p = a.x + dx * first, q = a.x + dx * last
    for (let x = cell(Math.min(p, q)); x <= cell(Math.max(p, q)); x++) {
      // Not measured in x, where a line that is almost upright has no width left.
      const s = dx === 0 ? 0 : (x - 0.5 - a.x) / dx, t = dx === 0 ? 1 : (x + 0.5 - a.x) / dx
      const part = Math.min(last, Math.max(s, t)) - Math.max(first, Math.min(s, t))
      if (part <= 1 - slack) continue
      const cost = rows[y]![x]!
      if (cost > most && !(x === cell(a.x) && y === cell(a.y)) && !(x === cell(b.x) && y === cell(b.y))) return Infinity
      sum += cost * part
    }
  }
  return finite(sum * Vec2.distance(a, b))
}

/** How large a disc has room at a point, up to a radius. */
function room(rows: Rows, p: Point, radius: number) {
  const right = rows[0]!.length - 0.5, bottom = rows.length - 0.5, margin = radius + 0.5
  let free = square(Math.max(0, Math.min(radius, p.x + 0.5, p.y + 0.5, right - p.x, bottom - p.y)))
  for (let y = Math.max(0, Math.ceil(p.y - margin)); y <= Math.min(bottom, p.y + margin); y++) {
    for (let x = Math.max(0, Math.ceil(p.x - margin)); x <= Math.min(right, p.x + margin); x++) {
      if (rows[y]![x] === 0) free = Math.min(free, gap(p, x, y))
    }
  }
  return Math.sqrt(free)
}

/**
 * The nearest center where the disc has room and that it can go to in a straight line, as a cell or -1.
 * A disc that is too near a wall keeps the room that it has on the way, and never less.
 */
export function enter(rows: Rows, p: Point, radius: number) {
  const width = rows[0]!.length, column = cell(p.x), line = cell(p.y)
  // A disc that has room in every open cell can always go to the center of its own.
  if (radius <= 0.5) return costAt(rows, p) ? line * width + column : -1
  const free = room(rows, p, radius), around = Math.ceil(radius - 0.5)
  let best = Infinity, id = -1
  for (let y = Math.max(0, line - around); y <= Math.min(rows.length - 1, line + around); y++) {
    for (let x = Math.max(0, column - around); x <= Math.min(width - 1, column + around); x++) {
      const at = { x, y }, distance = square(x - p.x) + square(y - p.y)
      if (distance < best && fits(rows, at, at, radius) && fits(rows, p, at, free)) {
        best = distance
        id = y * width + x
      }
    }
  }
  return id
}

/**
 * Straight lines over the cells of a route. A line replaces cells when the disc has room, it costs no more than they do,
 * and it enters no cell between its ends that costs more than the cheapest of them. Without the last rule, a unit that
 * asks again on the way can go back and forth for ever.
 * It pulls the route straight from both ends and keeps the cheaper way.
 */
export function straighten(rows: Rows, from: Point, cells: readonly Point[], radius: number): { path: Path; cost: number } {
  const home = cells[0]!
  const points = from.x === home.x && from.y === home.y ? cells : [from, ...cells]
  const goal = points.length - 1
  if (goal === 0) return { path: [from], cost: 0 }
  const walked = [0]
  for (let i = 1; i <= goal; i++) walked.push(walked[i - 1]! + ground(rows, points[i - 1]!, points[i]!))
  const less = (a: number, b: number) => a < b * slack
  function line(i: number, j: number) {
    if (!fits(rows, points[i]!, points[j]!, radius)) return Infinity
    let least = Infinity
    for (let k = Math.min(i, j); k <= Math.max(i, j); k++) least = Math.min(least, costAt(rows, points[k]!))
    return ground(rows, points[i]!, points[j]!, least)
  }

  function pull(start: number, end: number) {
    const path: Path = [points[start]!], way = Math.sign(end - start)
    let cost = 0
    for (let at = start; at !== end;) {
      const left = Math.abs(end - at)
      // A single step stays as it is. Double the number of steps until a line fails, then halve what is left.
      let near = 1, far = left + 1, price = Math.abs(walked[at + way]! - walked[at]!)
      while (far - near > 1) {
        const steps = far > left ? Math.min(near * 2, left) : Math.floor((near + far) / 2), to = at + way * steps
        const next = line(at, to)
        if (less(Math.abs(walked[to]! - walked[at]!), next)) far = steps
        else {
          near = steps
          price = next
        }
      }
      cost += price
      path.push(points[at += way * near]!)
    }
    return { path, cost }
  }

  const ahead = pull(0, goal), back = pull(goal, 0), direct = line(0, goal)
  const best = less(back.cost, ahead.cost) ? { path: back.path.reverse() as Path, cost: back.cost } : ahead
  return less(best.cost, direct) ? best : { path: [from, points[goal]!], cost: direct }
}

/** A corner that is farther away than this is good enough to go for. A path of cells has a corner in each of them. */
const Far = 12

const along = (a: Point, b: Point, t: number): Point => t === 1 ? b : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }

/**
 * Where on a path a disc should go to now, wherever it stands, and how long the way is from there on. Nothing if it can
 * go to no part of the path in a straight line. It starts from the part that is nearest and in sight, so nobody has to
 * remember how far it was. From there it goes for the next corner, for the one after that as soon as the line there has
 * room and costs no more, and otherwise for the last point before the corner that it sees. Without a map it goes to each
 * corner.
 */
export function rejoin(rows: Rows | undefined, path: readonly Point[], at: Point, radius: number): { to: Point; left: number } | undefined {
  const sees = (to: Point) => !rows || fits(rows, at, to, radius)
  const last = path.length - 1
  const parts = path.map((b, i) => {
    const a = path[Math.max(0, i - 1)]!, dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
    const p = along(a, b, length > 0 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / length)) : 1)
    return { p, corner: i, far: Vec2.distance(at, p) }
  })
  // Of two at one distance it is the later one, which is the way on from a corner.
  const joins = parts.sort((a, b) => a.far - b.far || b.corner - a.corner).find(({ p }) => sees(p))
  if (!joins) return undefined
  let { p: to, corner } = joins
  if (sees(path[corner]!)) {
    // Without a map nobody knows what is beside the path, so it goes to each corner. It can end up a hair away from one.
    const passes = (now: Point, next: Point) => rows
      ? Vec2.distance(at, now) < Far && sees(next) && ground(rows, at, next) * slack <= ground(rows, at, now) + ground(rows, now, next)
      : Vec2.distance(at, now) <= radius / 1000
    while (corner < last && passes(path[corner]!, path[corner + 1]!)) corner++
    to = path[corner]!
  } else {
    let from = 0, until = 1
    for (let k = 0; k < 6; k++) {
      const middle = (from + until) / 2
      if (sees(along(to, path[corner]!, middle))) from = middle
      else until = middle
    }
    to = along(to, path[corner]!, from)
  }
  let left = Vec2.distance(at, to) + Vec2.distance(to, path[corner]!)
  for (let i = corner; i < last; i++) left += Vec2.distance(path[i]!, path[i + 1]!)
  return { to, left }
}
