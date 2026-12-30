/**
 * Which velocity a unit should have, so that it gets where it wants to and touches nobody. Plain arithmetic on what the
 * last commit says, so every unit can work out its own, in any order.
 *
 * It takes two steps. The first one picks a direction. It tries some around the wanted one, and weighs how far each is from
 * that against how soon the unit would meet somebody or a wall. That is a judgement about the next seconds, and it may be
 * wrong. The second one takes back what this tick must not do. It bends the velocity to within half planes,
 * `x * vx + y * vy <= most`: a unit goes at most to its side of the line between it and each other unit, and into no wall.
 * Both sides of a line follow from the commit, so units that all keep to theirs cannot overlap. Standing still keeps to
 * all of them, so there is always an answer.
 */
import { magnitude } from "../math/internal.js"
import * as Scalar from "../math/Scalar.js"
import type { Vec2 } from "../math/Vec2.js"
import { gap, hits } from "./body.js"

export type Rows = readonly (readonly number[])[]

/** Who goes first, and where to. A unit that makes way for another one passes on that one's turn, and not its own. */
export interface Turn {
  /** The velocity that it tried to have, after making way. */
  readonly x: number
  readonly y: number
  /** The lowest goes first. It is below `Later` for each unit, and after all of those once it was at its goal. */
  readonly rank: number
}
/** A unit as it was after the last tick. Velocities are in the time of who asks. */
export interface Mover extends Vec2 {
  readonly id: number
  /** How it moved in the last tick, per second. */
  readonly vx: number
  readonly vy: number
  readonly radius: number
  /** Whether it steered in the last tick. Who did not gives way to nobody. */
  readonly steers: boolean
  readonly turn: Turn
  /** The goal that it came for, once it was there. */
  readonly goal?: Vec2 | undefined
}
export interface Task {
  /** Its own place among those who go first. */
  readonly rank: number
  readonly wanted: Vec2
  readonly speed: number
  readonly dt: number
  readonly rows?: Rows | undefined
  /** Seconds until it is at its goal. What is farther away than that does not matter. */
  readonly left?: number
}

/** Seconds that a unit looks ahead, and at least that many right before its goal. */
export const Ahead = 2
const Near = 0.75
/** What it costs to meet somebody soon, against going another way than wanted and against changing the way at all. */
const Risk = 0.5
const Keep = 0.4
/** Who is met sooner than this is in the way already. If it does not steer, waiting for it to go away costs this much. */
const Soon = 0.3
const Wait = 1
/** Who moves and does not steer counts as this much sooner, because nobody else gets out of its way. */
const Stern = 6
/** A unit takes this many seconds to change from standing to its speed, while others are around. */
const Smooth = 0.1
/** Units that overlap would be apart after this many seconds, if nothing else was in the way. */
const Apart = 0.1
/** Who gets less than this part of its wanted velocity is stuck. Then it does not mind those it goes before, and later they make way. */
const Pressing = 0.25
const Stuck = 0.5
/** The same for one that asks somebody who rests. It is to go around that one, if it can. */
const Rouse = 0.1
/** Who was at its goal goes after all who were not. Every other rank is below this. */
export const Later = 2 ** 52
/** Who is stuck asks those to make way that are nearer than this, in parts of both radii. */
const Push = 0.3
/** Cells around it whose walls count when a unit picks a direction. */
const Walls = 1.2
/** How near a unit is to one that stands, in parts of both radii, when that one is what keeps it from its goal. */
const Touch = 1.25

const slack = 1e-9
const directions = [0, 8, 16, 25, 35, 45, 60, 75, 90, 115, 140, 180].flatMap(degrees => {
  const angle = degrees / 180 * Math.PI, c = Scalar.cos(angle), s = Scalar.sin(angle)
  // The right hand first, so two that meet head on pass each other.
  return degrees === 0 || degrees === 180 ? [{ c, s: 0 }] : [{ c, s: -s }, { c, s }]
})

/** Whether it wants to stay where it is. It moves only to make way, and the others go around it if they can. */
const rests = ({ steers, turn }: Mover) => steers && turn.x === 0 && turn.y === 0

interface Plane extends Vec2 {
  readonly most: number
}

/** The point of a plane's edge that is nearest to a velocity, within the planes before it and the speed. */
function onEdge(planes: readonly Plane[], at: number, soft: number, more: number, speed: number, { x, y }: Vec2) {
  const { x: nx, y: ny, most } = planes[at]!, b = most + (at >= soft ? more : 0), room = speed * speed - b * b
  if (room < 0) return undefined
  let to = Math.sqrt(room), from = -to
  for (let i = 0; i < at; i++) {
    const other = planes[i]!, along = other.y * nx - other.x * ny
    const left = other.most + (i >= soft ? more : 0) - b * (other.x * nx + other.y * ny)
    if (Math.abs(along) < slack) {
      if (left < -slack) return undefined
    } else if (along > 0) to = Math.min(to, left / along)
    else from = Math.max(from, left / along)
    if (from > to + slack) return undefined
  }
  const t = Math.max(from, Math.min(to, y * nx - x * ny))
  return { x: nx * b - ny * t, y: ny * b + nx * t }
}

/** The velocity nearest to the wanted one that keeps to all planes, those from `soft` on eased by `more`. */
function nearest(planes: readonly Plane[], soft: number, more: number, speed: number, wanted: Vec2): Vec2 | undefined {
  let v: Vec2 | undefined = wanted
  for (let i = 0; i < planes.length; i++) {
    const { x, y, most } = planes[i]!
    if (x * v.x + y * v.y <= most + (i >= soft ? more : 0) + slack) continue
    v = onEdge(planes, i, soft, more, speed, wanted)
    if (!v) return undefined
  }
  return v
}

/** The nearest velocity, or the one that breaks the worst of the planes from `soft` on least. */
function solve(planes: readonly Plane[], soft: number, speed: number, wanted: Vec2): Vec2 {
  const found = nearest(planes, soft, 0, speed, wanted)
  if (found) return found
  // Standing still breaks them by at most this.
  let low = 0, high = 0, best: Vec2 = { x: 0, y: 0 }
  for (let i = soft; i < planes.length; i++) high = Math.max(high, -planes[i]!.most)
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2, v = nearest(planes, soft, middle, speed, wanted)
    if (v) {
      best = v
      high = middle
    } else low = middle
  }
  return best
}

/** Which way two units go that stand on one spot. Each has a direction of its own, unless their ids are 1024 apart. */
function between(a: number, b: number): Vec2 {
  const of = (id: number) => {
    const t = id * 633 % 1024 / 512 - 1, s = 1 + t * t
    return { x: 2 * t / s, y: (1 - t * t) / s }
  }
  const from = of(a), to = of(b), x = to.x - from.x, y = to.y - from.y, d = magnitude(x, y)
  return d === 0 ? { x: a < b ? 1 : -1, y: 0 } : { x: x / d, y: y / d }
}

/** Where a unit may go in this tick for the sake of another one. If they overlap or are about to, also where it should go. */
function limits(me: Mover, other: Mover, dt: number, hard: Plane[], soft: Plane[]) {
  const px = other.x - me.x, py = other.y - me.y, d = magnitude(px, py), both = me.radius + other.radius
  const n = d === 0 ? between(me.id, other.id) : { x: px / d, y: py / d }, half = Math.max(0, d - both) / (2 * dt)
  const mine = n.x * me.vx + n.y * me.vy, its = n.x * other.vx + n.y * other.vy
  hard.push({
    ...n, most: me.steers
      // The line goes along with the two, as far as that leaves room for both to stand still.
      ? other.steers ? half + Math.max(-half, Math.min(half, (mine + its) / 2)) : Math.max(0, 2 * half + Math.min(0, its))
      // The others do not know yet that this one steers. They leave it the room to go on as it did, up to where they are.
      : other.steers ? Math.min(2 * half, Math.max(0, mine)) : half
  })
  // Who does not steer will not stop either, so a unit goes back as fast as that one comes.
  const apart = Math.min(0, d - both) * (other.steers ? 0.5 : 1) / Apart, most = other.steers ? apart : Math.min(apart, 2 * half + its)
  if (most < 0) soft.push({ ...n, most })
}

/** Seconds until a unit with this velocity meets another one, that is at (px, py) from it. */
function meets(px: number, py: number, both: number, vx: number, vy: number) {
  const b = px * vx + py * vy, c = px * px + py * py - both * both
  if (b <= 0) return Infinity
  if (c <= 0) return 0
  const e = b * b - (vx * vx + vy * vy) * c
  return e <= 0 ? Infinity : c / (b + Math.sqrt(e))
}

/** Seconds until a unit with this velocity meets the square of a cell. */
function strikes(px: number, py: number, vx: number, vy: number, radius: number) {
  const reach = radius + 0.5
  let from = 0, to = Infinity
  const pass = (p: number, v: number) => {
    if (v === 0) {
      if (Math.abs(p) >= reach) to = -1
      return
    }
    const a = (p - reach) / v, b = (p + reach) / v
    from = Math.max(from, Math.min(a, b))
    to = Math.min(to, Math.max(a, b))
  }
  pass(px, vx)
  pass(py, vy)
  if (from > to || to <= 0) return Infinity
  const x = from * vx - px, y = from * vy - py
  if (Math.abs(x) <= 0.5 || Math.abs(y) <= 0.5) return from
  return meets(px + Math.sign(x) * 0.5, py + Math.sign(y) * 0.5, radius, vx, vy)
}

/** The blocked cells around a unit, and what is outside of the map. */
function blocks(rows: Rows, { x, y, radius }: Mover) {
  const found: Vec2[] = [], reach = radius + Walls
  for (let j = Math.max(-1, Math.ceil(y - reach)); j <= Math.min(rows.length, y + reach); j++) {
    for (let i = Math.max(-1, Math.ceil(x - reach)); i <= Math.min(rows[0]!.length, x + reach); i++) if (!rows[j]?.[i]) found.push({ x: i, y: j })
  }
  return found
}

/** The best of some velocities around the wanted one. */
function choose(me: Mover, others: readonly Mover[], { wanted, speed, rows, left = Infinity }: Task): Vec2 {
  const length = magnitude(wanted.x, wanted.y)
  if (others.length === 0 || length === 0 && others.every(o => o.steers)) return wanted
  const ahead = Math.max(Near, Math.min(left, Ahead)), walls = rows ? blocks(rows, me) : []
  const pressing = length > 0 && me.steers && me.vx * wanted.x + me.vy * wanted.y < Pressing * length * length
  const met = others.flatMap(o => {
    // Who goes first and is stuck does not look out for the others. They do.
    if (o.steers && pressing && me.turn.rank < o.turn.rank) return []
    // Who rests lets the others go around. It minds only those who will not.
    if (o.steers && length === 0) return []
    const x = o.x - me.x, y = o.y - me.y
    // Of two that both steer, each does half of what it takes.
    const solid = !o.steers || rests(o), shared = !solid && me.steers
    return [{ x, y, both: me.radius + o.radius, by: shared ? 2 : 1, solid, stern: !o.steers && magnitude(o.vx, o.vy) > speed / 10 ? Stern : 1,
      vx: shared ? me.vx + o.vx : o.vx, vy: shared ? me.vy + o.vy : o.vy }]
  })
  if (length === 0 && met.length === 0) return wanted
  const way = length === 0 ? { x: speed, y: 0 } : wanted
  let best = wanted, least = Infinity, wait = 0, first = true
  const consider = (x: number, y: number) => {
    let cost = (magnitude(x - wanted.x, y - wanted.y) + Keep * magnitude(x - me.vx, y - me.vy)) / speed, time = ahead
    if (cost >= least) return
    // The wanted way was found on the map.
    if (!first) for (const wall of walls) time = Math.min(time, strikes(wall.x - me.x, wall.y - me.y, x, y, me.radius * 0.999))
    for (const o of met) {
      const t = meets(o.x, o.y, o.both, o.by * x - o.vx, o.by * y - o.vy) / o.stern
      if (t < time) time = t
      if (first && o.solid && t < Soon) wait = Wait
    }
    first = false
    if (time < ahead) cost += Risk * (1 / (time + 0.05) - 1 / (ahead + 0.05))
    if (x === 0 && y === 0) cost += wait
    if (time < Soon) cost += wait
    if (cost < least - slack) {
      least = cost
      best = { x, y }
    }
  }
  if (length === 0) consider(0, 0)
  for (const part of [1, 0.5]) {
    for (const { c, s } of directions) consider(part * (way.x * c - way.y * s), part * (way.x * s + way.y * c))
  }
  consider(0, 0)
  return best
}

/** The walls that a unit cannot pass whatever it does. It returns the corners that it may have to go around. */
function walls(rows: Rows, { x, y, radius }: Mover, speed: number, dt: number, hard: Plane[]) {
  const right = rows[0]!.length - 0.5, bottom = rows.length - 0.5
  const flat = (nx: number, ny: number, far: number) => hard.push({ x: nx, y: ny, most: Math.max(0, far - radius) / dt })
  flat(-1, 0, x + 0.5)
  flat(1, 0, right - x)
  flat(0, -1, y + 0.5)
  flat(0, 1, bottom - y)
  const corners: Vec2[] = [], reach = radius + speed * dt + 0.5
  const blocked = (i: number, j: number) => rows[j]?.[i] === 0
  for (let j = Math.max(0, Math.ceil(y - reach)); j <= Math.min(bottom, y + reach); j++) {
    for (let i = Math.max(0, Math.ceil(x - reach)); i <= Math.min(right, x + reach); i++) {
      if (!blocked(i, j)) continue
      const dx = i - x, dy = j - y, beside = Math.abs(dx) <= 0.5, level = Math.abs(dy) <= 0.5
      if (beside && level) continue
      if (beside) flat(0, Math.sign(dy), Math.abs(dy) - 0.5)
      else if (level) flat(Math.sign(dx), 0, Math.abs(dx) - 0.5)
      else corners.push({ x: i, y: j })
    }
  }
  return corners
}

/** Whoever goes first among those that are stuck right behind this unit. */
function pusher(me: Mover, rank: number, others: readonly Mover[], resting: boolean): Mover | undefined {
  let first: Mover | undefined, turn: Turn = { x: 0, y: 0, rank }
  for (const o of others) {
    if (!o.steers || o.turn.rank >= (resting ? Math.min(turn.rank, Later) : turn.rank)) continue
    const px = me.x - o.x, py = me.y - o.y, d = magnitude(px, py), { x, y } = o.turn, w = x * x + y * y
    if (d === 0 || w === 0 || d > (me.radius + o.radius) * (1 + Push)) continue
    if (o.vx * x + o.vy * y > (resting ? Rouse : Stuck) * w || px * x + py * y < 0) continue
    first = o
    turn = o.turn
  }
  return first
}

/** The velocity for this tick. Everybody in `others` may matter to the unit, the nearest ones first. */
export function steer(me: Mover, others: readonly Mover[], task: Task): { readonly velocity: Vec2; readonly turn: Turn } {
  const { speed, dt, rows, left = Infinity } = task, length = magnitude(task.wanted.x, task.wanted.y)
  let { wanted, rank } = task
  if (length > speed) wanted = { x: wanted.x * speed / length, y: wanted.y * speed / length }
  const behind = speed > 0 ? pusher(me, rank, others, length === 0) : undefined
  if (behind) {
    // Out of its way: ahead of it, and to the side that the unit is on.
    const { turn: its } = behind, w = magnitude(its.x, its.y), px = me.x - behind.x, py = me.y - behind.y, d = magnitude(px, py)
    const side = its.x * py - its.y * px > slack ? 1 : -1
    const x = px / d - side * its.y / w, y = py / d + side * its.x / w, l = magnitude(x, y)
    wanted = { x: x / l * speed, y: y / l * speed }
    rank = its.rank
  }
  let to = speed > 0 ? choose(me, others, { ...task, wanted, left: behind ? Infinity : left }) : wanted
  // To stop takes no time, or it would run past its goal and come back.
  if (me.steers && others.length > 0 && left > dt && (to.x !== 0 || to.y !== 0)) {
    const dx = to.x - me.vx, dy = to.y - me.vy, d = magnitude(dx, dy), most = speed * dt / Smooth
    if (d > most) to = { x: me.vx + dx * most / d, y: me.vy + dy * most / d }
    const l = magnitude(to.x, to.y)
    if (l > speed) to = { x: to.x * speed / l, y: to.y * speed / l }
  }
  const hard: Plane[] = [], soft: Plane[] = []
  let corners = rows ? walls(rows, me, speed, dt, hard) : []
  for (const other of others) limits(me, other, dt, hard, soft)
  for (;;) {
    const velocity = solve(soft.length > 0 ? [...hard, ...soft] : hard, hard.length, speed, to)
    // A corner limits only who would hit it. Its plane would stop a unit in a passage as wide as itself.
    const then = { x: me.x + velocity.x * dt, y: me.y + velocity.y * dt }, reach = me.radius * me.radius * (1 - slack)
    const hit = corners.find(({ x, y }) => hits(me, then, x, y, reach))
    if (!hit) return { velocity, turn: { x: wanted.x, y: wanted.y, rank } }
    corners = corners.filter(it => it !== hit)
    const dx = hit.x - me.x, dy = hit.y - me.y, far = Math.sqrt(gap(me, hit.x, hit.y))
    hard.push({
      x: (dx - Math.sign(dx) * 0.5) / far, y: (dy - Math.sign(dy) * 0.5) / far, most: Math.max(0, far - me.radius) / dt
    })
  }
}

/** Whether a unit is as near to its goal as it gets, because one that stands there or came for the same goal is in front of it. */
export function taken(me: Mover, others: readonly Mover[], goal: Vec2, speed: number): boolean {
  const gx = goal.x - me.x, gy = goal.y - me.y, far = magnitude(gx, gy)
  return others.some(o => {
    const both = me.radius + o.radius, x = o.x - me.x, y = o.y - me.y, d = magnitude(x, y)
    if (o.steers && !rests(o) || magnitude(o.vx, o.vy) > speed / 10 || d > both * Touch || x * gx + y * gy < d * far / 4) return false
    return magnitude(goal.x - o.x, goal.y - o.y) < both || o.goal !== undefined && magnitude(goal.x - o.goal.x, goal.y - o.goal.y) < both
  })
}
