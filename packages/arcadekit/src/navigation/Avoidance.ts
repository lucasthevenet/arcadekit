/**
 * Units that see each other coming. Each one says how it wants to move, and gets the velocity that it should have so that
 * it touches nobody. It moves itself.
 *
 * What a unit knows of the others is the last commit: where they were after the last tick, and how far that tick had moved
 * them. So it does not matter who asks first, or what moved the others.
 */
import * as Effect from "effect/Effect"
import { cellOf } from "../internal/node/cell.js"
import { poseOf, stood } from "../internal/node/place.js"
import { deltaOf, rateOf, timeAround, timeOf, turnAt } from "../internal/node/time.js"
import { actor, type Live, Making, pathOf, reach, rest, type Saved, touch, type Tree, write } from "../internal/node/tree.js"
import { magnitude } from "../math/internal.js"
import * as Vec2 from "../math/Vec2.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import * as Groups from "../physics/internal/Groups.js"
import { type Box, bvh, type Leaf, type Search } from "../spatial/search.js"
import { Ahead, Later, type Mover, type Rows, steer as solve, taken, type Turn } from "./avoid.js"
import { rejoin } from "./body.js"
import type { Grid } from "./grid.js"

export interface Options {
  /** The size of the unit, a circle on the ground around the place of its node. */
  readonly radius: number
  /** Which units it minds, by `Groups.make` as for bodies. Two mind each other if both accept the other. All by default. */
  readonly groups?: number
}

export interface Limits {
  /**
   * The most it may go in any direction, per second. For `steer` it is the length of the wanted velocity by default, so a
   * unit that wants to stand makes way only if this says how fast.
   */
  readonly speed?: number
  /** Stay out of its walls. A cell is one unit of length, as for `Nav`. */
  readonly map?: Grid
}

export interface Step {
  /** Move by this for one tick. */
  readonly velocity: Vec2.Vec2
  /** Whether the unit has been at the end, or is as near as those let it that stand there already. */
  readonly arrived: boolean
  /** Whether it sees no part of the path any more. Then it stands. Search again from where it is. */
  readonly lost: boolean
}

export interface Unit {
  /** The velocity that a unit should have in this tick to go as wanted and touch nobody. */
  readonly steer: (wanted: Vec2.Vec2, limits?: Limits) => Effect.Effect<Vec2.Vec2>
  /** The same for a unit that walks a path, from wherever it stands to the end. */
  readonly follow: (path: readonly Vec2.Vec2[], limits: Limits & { readonly speed: number }) => Effect.Effect<Step>
}

/** What a unit keeps, in the time of the match. The rest of it is where its node is. */
interface Kept extends Vec2.Vec2 {
  /** The tick in which it last steered. */
  readonly steered: number
  readonly turn: Turn
  readonly goal: Vec2.Vec2 | null
  /** How much of it is its own, for one with fewer turns. The rest is that of what carries it, which moves in each tick. */
  readonly own?: Vec2.Vec2
}
interface Part {
  readonly at: number
  readonly radius: number
  readonly groups: number
}
interface Member extends Leaf {
  readonly mover: Mover
  /** How far it gets while others look ahead. */
  readonly way: number
  readonly groups: number
  /** How high it is above the ground, for a game in 3D. */
  readonly height: number
}
interface Crowd {
  readonly search: Search<Member>
  /** The longest way of all, and the most that one of them moves per second. */
  readonly way: number
  readonly fastest: number
}

const Key = "Avoidance"
/** A unit looks out for this many others, the nearest ones. Those that it could touch in this tick always count. */
const Most = 12
const still = Vec2.make(0, 0)

const partOf = (node: Live) => node.parts.get(Key) as Part | undefined
const meet = (a: number, b: number) => ((a >>> 16) & b & 0xffff) !== 0 && ((b >>> 16) & a & 0xffff) !== 0

/** Whether a node, or what carries it, has a place in 3D. */
function deep(node: Live): boolean {
  for (let at: Live | undefined = node; at; at = at.parent) {
    if (at.place?.space === Node2D.space) return false
    if (at.place?.space === Node3D.space) return true
  }
  throw new TypeError(`${pathOf(node)} is a unit without a place. Give it Node2D.place, Node3D.place or a body`)
}
/** Where a node is on the ground, and how high. It asks for a pose of the dimension of its place. */
function ground(node: Live, pose: <P>(space: { readonly identity: P } & Parameters<typeof poseOf<P>>[1]) => P | undefined): Vec2.Vec2 & { readonly height: number } {
  const at = deep(node) ? pose(Node3D.space) : undefined
  if (at) return { x: at.x, y: at.z, height: at.y }
  const { x, y } = pose(Node2D.space)!
  return { x, y, height: 0 }
}
const now = (node: Live) => ground(node, space => poseOf(node, space))
const then = (node: Live) => ground(node, space => stood(node, space))

/** The last tick before this one in which a unit could steer. */
function lastTurn(node: Live) {
  const { tick } = node.tree, clock = timeOf(node).clock()
  return clock && clock.pace > 0 && clock.every > 1 ? turnAt(clock, tick - 1) : tick - 1
}

/** The units of the last commit. A tick in which nothing changes keeps the root, but who steered in the last tick is another matter. */
const known = new WeakMap<Tree, { readonly root: Saved; readonly tick: number; readonly crowd: Crowd }>()

const nobody: Crowd = { search: () => {}, way: 0, fastest: 0 }
function crowdOf(tree: Tree): Crowd {
  const root = tree.root.last
  if (!root) return nobody
  const found = known.get(tree)
  if (found?.root === root && found.tick === tree.tick) return found.crowd
  // Those that end in this tick are still here, and those that joined in it were not saved yet. A rollback makes some again,
  // which changes their order in the map.
  let way = 0, fastest = 0
  const members = [...tree.byId.values()].filter(node => node.last && partOf(node)).sort((a, b) => a.id - b.id).map((node, i): Member => {
    const { radius, groups, at: cell } = partOf(node)!, kept = node.last!.cells[cell] as Kept, { rate } = timeOf(node)
    const { x, y, height } = then(node)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError(`${pathOf(node)} is at ${x}, ${y}, which is no place`)
    const speed = magnitude(kept.x, kept.y), its = rate > 0 ? Ahead / rate * speed : 0
    way = Math.max(way, its)
    fastest = Math.max(fastest, speed)
    return {
      at: i, min: [x - radius, y - radius, 0], max: [x + radius, y + radius, 0], way: its, groups, height,
      mover: {
        id: node.id, x, y, vx: kept.x, vy: kept.y, radius,
        steers: kept.steered >= lastTurn(node), turn: kept.turn, goal: kept.goal ?? undefined
      }
    }
  })
  const crowd = { search: bvh(members), way, fastest }
  known.set(tree, { root, tick: tree.tick, crowd })
  return crowd
}

/** Movers by how far they are. Equal ones go by where they are, and by who joined first only if they are on one spot. */
class Nearest {
  readonly movers: Mover[] = []
  readonly fars: number[] = []
  add(mover: Mover, far: number, most: number) {
    const { movers, fars } = this
    const after = (k: number) => fars[k]! - far || movers[k]!.x - mover.x || movers[k]!.y - mover.y || movers[k]!.id - mover.id
    let k = movers.length
    if (k === most && after(k - 1) < 0) return
    while (k > 0 && after(k - 1) > 0) k--
    movers.splice(k, 0, mover)
    fars.splice(k, 0, far)
    if (movers.length <= most) return
    movers.pop()
    fars.pop()
  }
}

/** Whether a node goes where another one goes. A body has a place of its own, wherever its node is. */
function rides(node: Live, on: Live) {
  for (let at: Live | undefined = node; at; at = at.place?.free ? undefined : at.parent) if (at === on) return true
  return false
}

/** What takes a node with fewer turns along in each tick: a body, or what is above the node that has fewer turns than that. */
function carrierOf(node: Live): Live | undefined {
  for (let at: Live | undefined = node; at; at = at.parent) {
    if (at.place?.free) return at
    if (at.scaled && (timeAround(at).clock()?.every ?? 1) === 1) return standsOn(at.parent)
  }
  return undefined
}
/** The nearest node from here up that has a place. */
const standsOn = (node: Live | undefined): Live | undefined => !node || node.place ? node : standsOn(node.parent)
/** Where a unit would be by now if only what carries it had moved. */
const takenBy = (node: Live, carrier: Live) => ground(node, space => {
  const from = stood(carrier, space) ?? space.identity, to = poseOf(carrier, space), at = stood(node, space)
  // One that stands still leaves no rounding behind.
  return at && (JSON.stringify(from) === JSON.stringify(to) ? at : space.compose(to, space.relative(from, at)))
})

/** Whoever may matter to a unit, the nearest ones first. Who runs first in a tick does not change the order. */
function around(node: Live, at: Vec2.Vec2 & { readonly height: number }, radius: number, groups: number, speed: number, dt: number, span: number): readonly Mover[] {
  const { tree } = node, { search, way, fastest } = crowdOf(tree), close = new Nearest(), others = new Nearest()
  // From the edge of the other one to the middle of this one. Farther than `touch`, neither gets to the line between them before its next turn.
  const touch = (its: number) => radius + 3 * speed * dt + its * span, sight = radius + speed * Ahead
  const most = Math.max(sight + way, touch(fastest))
  const distance = ({ min, max }: Box) => magnitude(Math.max(0, min[0] - at.x, at.x - max[0]), Math.max(0, min[1] - at.y, at.y - max[1]))
  search(undefined, distance, most, ({ mover, way: its, height, groups: minds }) => {
    const far = magnitude(mover.x - at.x, mover.y - at.y) - mover.radius, limit = () => Math.min(most, Math.max(touch(fastest), others.fars[Most - 1] ?? Infinity))
    const nearby = far <= touch(magnitude(mover.vx, mover.vy))
    if (!nearby && far > sight + its || Math.abs(height - at.height) > radius + mover.radius || !meet(groups, minds)) return limit()
    // What carries it is no obstacle, and neither is what it carries.
    const other = tree.byId.get(mover.id)
    if (!other || rides(node, actor(other)) || rides(other, actor(node))) return limit()
    if (nearby) close.add(mover, far, Infinity)
    else others.add(mover, far, Most)
    return limit()
  })
  return [...close.movers, ...others.movers.slice(0, Math.max(0, Most - close.movers.length))]
}

/** Everything in the time of somebody for whom it goes at another pace. */
const paced = (mover: Mover, pace: number): Mover => pace === 1 ? mover : {
  ...mover, vx: mover.vx / pace, vy: mover.vy / pace, turn: { ...mover.turn, x: mover.turn.x / pace, y: mover.turn.y / pace }
}

const positive = (value: number, what: string) => {
  if (!(value > 0 && value < Infinity)) throw new RangeError(`Expected a positive finite ${what}, not ${value}`)
  return value
}
const speedOf = (value: number) => {
  if (!(value >= 0 && value < Infinity)) throw new RangeError(`Expected a nonnegative finite speed, not ${value}`)
  return value
}
function rowsOf(map: Grid | undefined): Rows | undefined {
  if (map && map._tag !== "Grid") throw new TypeError("Units stay out of the walls of a Nav.grid. On a mesh, leave the map out")
  return map?.rows
}
function checked({ radius, groups = Groups.all }: Options) {
  if (!Number.isInteger(groups) || groups < 0 || groups > 0xffffffff) throw new RangeError("Expected groups from Groups.make")
  return { radius: positive(radius, "radius"), groups }
}

/**
 * Let units mind this node, and let it steer around them. A node that never steers gives way to nobody, and the others go
 * around it. Its place is that of its node, or of what carries it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Vec2 } from "arcadekit/math"
 * import { Avoidance, Steering } from "arcadekit/navigation"
 *
 * class Guard extends Node.Service<Guard>()("Guard", {
 *   make: Effect.fn(function*({ goal }: { readonly goal: Vec2.Vec2 }) {
 *     const place = yield* Node2D.place(Vec2.zero), unit = yield* Avoidance.unit({ radius: 0.4 })
 *     yield* Node.process(Effect.gen(function*() {
 *       const at = yield* place.get, delta = yield* Node.delta
 *       const velocity = yield* unit.steer(Steering.arrive(at, goal, 3, 1), { speed: 3 })
 *       yield* place.set({ ...at, x: at.x + velocity.x * delta, y: at.y + velocity.y * delta })
 *     }))
 *   })
 * }) {}
 * ```
 */
export const unit = (options: Options): Effect.Effect<Unit, never, Making> => Effect.map(Making, (node): Unit => {
  const { tree, id } = node, { radius, groups } = checked(options)
  if (tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and Avoidance.unit is for a game`)
  if (node.parts.has(Key)) throw new TypeError(`${pathOf(node)} is a unit already`)
  const cell = cellOf<Kept>(node, { x: 0, y: 0, steered: -1, turn: { x: 0, y: 0, rank: id }, goal: null })
  node.parts.set(Key, { at: cell.at, radius, groups } satisfies Part)
  const kept = () => node.cells[cell.at] as Kept
  const keep = (value: Kept) => {
    touch(node)
    write(node, cell.at, Object.freeze(value))
  }
  // How far its last answer takes it, which counts in this tick only.
  let told = { tick: -1, far: 0 }
  // After everything has moved, whatever moved it. So a body and what is carried have a velocity like the others.
  const measure = Effect.sync(() => {
    if (!node.last) return
    const from = then(node), to = now(node), before = kept(), clock = timeOf(node).clock(), { dt } = tree
    // One with fewer turns walks for all the ticks since the last one at once, and stands until the next.
    const strides = clock !== undefined && clock.every > 1, turn = strides ? deltaOf(node) : 0, span = turn > 0 ? turn / clock!.pace : dt
    const carrier = strides ? carrierOf(node) : undefined, left = carrier ? takenBy(node, carrier) : from
    const carried = Vec2.make((left.x - from.x) / dt, (left.y - from.y) / dt), way = magnitude(to.x - left.x, to.y - left.y)
    // Farther than its own width in a tick, and than it was told, is no walk but a jump to somewhere else.
    // A tick that runs again after a rollback may not ask, so the cell says whether what it was told is of this run.
    const jump = magnitude(left.x - from.x, left.y - from.y) > 2 * radius || way > 2 * radius * Math.max(1, span / dt)
      && !(before.steered === tree.tick && told.tick === tree.tick && way <= told.far * 1.01)
    // Between two turns it goes on as it did, unless its time stands still or something else moves it.
    const goesOn = strides && turn === 0 && way === 0 && clock.pace > 0
    const own = jump ? still : goesOn ? before.own ?? Vec2.make(before.x - carried.x, before.y - carried.y) : Vec2.make((to.x - left.x) / span, (to.y - left.y) / span)
    // It adds zero, because a checkpoint has no negative one.
    const x = jump ? 0 : own.x + carried.x + 0, y = jump ? 0 : own.y + carried.y + 0, goal = jump ? null : before.goal
    const { own: was, ...rest } = before
    if (x === before.x && y === before.y && goal === before.goal && (strides ? was?.x === own.x && was.y === own.y : !was)) return
    keep({ ...rest, x, y, goal, ...(strides && { own: Vec2.make(own.x + 0, own.y + 0) }) })
  })
  const late = { node, step: measure }
  tree.late.add(late)
  node.undo.push(() => { tree.late.delete(late) })

  /** The velocity for a goal, or for none. `plan` says what is wanted, once it is known who is around. */
  function go(speed: number, map: Grid | undefined, plan: (at: Vec2.Vec2, dt: number, blocked: (goal: Vec2.Vec2) => boolean) => {
    readonly wanted: Vec2.Vec2; readonly left?: number; readonly goal?: Vec2.Vec2 | undefined; readonly lost?: boolean
  }): Vec2.Vec2 {
    reach(node)
    rest(node)
    const dt = deltaOf(node), pace = rateOf(node), at = now(node), rows = rowsOf(map)
    // Nobody can look out for a unit that joined in this tick.
    if (dt === 0 || !node.last) return still
    // What the others know of it, however often it asks in this tick.
    const before = node.last.cells[cell.at] as Kept
    const me: Mover = {
      x: at.x, y: at.y, id, radius, vx: before.x / pace, vy: before.y / pace, turn: before.turn,
      steers: before.steered >= lastTurn(node)
    }
    const others = around(node, at, radius, groups, speed, dt, dt / pace).map(other => paced(other, pace))
    const { wanted, left, goal, lost } = plan(at, dt, goal => taken(me, others, goal, speed))
    if (lost || speed === 0) return still
    const { velocity, turn } = solve(me, others, { wanted, speed, dt, rows, rank: goal ? id + Later : id, ...(left !== undefined && { left }) })
    keep({ ...before, steered: tree.tick, turn: Object.freeze({ ...turn, x: turn.x * pace + 0, y: turn.y * pace + 0 }), goal: goal ? Vec2.make(goal.x + 0, goal.y + 0) : null })
    told = { tick: tree.tick, far: magnitude(velocity.x, velocity.y) * dt }
    return Vec2.make(velocity.x, velocity.y)
  }

  return {
    steer: (wanted, { map, speed = Vec2.length(wanted) } = {}) => Effect.sync(() => {
      const velocity = Vec2.make(wanted.x, wanted.y)
      return go(speedOf(speed), map, () => ({ wanted: velocity }))
    }),
    follow: (path, { map, speed }) => Effect.sync(() => {
      const end = path.at(-1)
      if (!end) throw new RangeError("Expected a path of at least one point")
      const before = (node.last?.cells[cell.at] ?? kept()) as Kept, been = before.goal?.x === end.x && before.goal.y === end.y
      let arrived = been, lost = false
      const velocity = go(speedOf(speed), map, (at, dt, blocked) => {
        // A body can end a hair away from where it was told to go.
        if (Vec2.distance(at, end) <= radius / 1000 || blocked(end)) {
          arrived = true
          return { wanted: still, goal: end }
        }
        const way = rejoin(rowsOf(map), path, at, radius)
        if (!way) {
          lost = true
          return { wanted: still, lost }
        }
        const far = Vec2.distance(at, way.to), pace = far === 0 ? 0 : Math.min(speed, far / dt) / far
        return { wanted: { x: (way.to.x - at.x) * pace, y: (way.to.y - at.y) * pace }, left: way.left / speed, goal: been ? end : undefined }
      })
      return Object.freeze({ velocity, arrived: arrived && !lost, lost })
    })
  }
})
