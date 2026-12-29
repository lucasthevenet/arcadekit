/** Plays a scene as nodes of a game in a session. It uses nothing but what `arcadekit` exports. */
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Nav } from "arcadekit/navigation"

export interface Unit {
  x: number
  y: number
  radius: number
  speed: number
  goal: { x: number; y: number }
  /** Walks straight to its goal and gives way to nobody, such as a player. Others still avoid it. */
  stubborn?: boolean
}
export interface Scene {
  units: Unit[]
  ticks: number
  /** Ticks per second. */
  rate: number
  /** A grid as `Nav.grid` takes it, cell size 1, cell (x, y) centered on (x, y). */
  rows?: number[][]
}
interface Props {
  readonly unit: Unit
  readonly map?: Nav.Grid | undefined
}

/** The way to a point anywhere in a cell. `Nav` finds the way to the middle of it. */
function route(map: Nav.Grid | undefined, from: Vec2.Vec2, goal: Vec2.Vec2, radius: number): readonly Vec2.Vec2[] {
  if (!map) return [goal]
  const cell = { x: Math.floor(goal.x + 0.5), y: Math.floor(goal.y + 0.5) }, found = Nav.findPath(map, from, cell, { radius })
  if (found._tag !== "Found") return []
  return cell.x === goal.x && cell.y === goal.y ? found.path : [...found.path, goal]
}

/** Finds its way and walks it. Others are in the way, and it goes around them. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ unit: { goal, radius, speed, ...at }, map }: Props) {
    const place = yield* Node2D.place(at), unit = yield* Avoidance.unit({ radius })
    const path = yield* Node.state(route(map, Vec2.make(at.x, at.y), goal, radius))
    yield* Node.process(Effect.gen(function*() {
      const way = yield* path.get, delta = yield* Node.delta
      if (way.length === 0) return
      const step = yield* unit.follow(way, { speed, ...(map && { map }) })
      if (step.lost) yield* path.set(route(map, yield* place.get, goal, radius))
      yield* place.update(now => ({ ...now, x: now.x + step.velocity.x * delta, y: now.y + step.velocity.y * delta }))
    }))
    return { pose: place.get }
  })
}) {}

/** Knows nothing of the others. It only says that it is there. */
class Stubborn extends Node.Service<Stubborn>()("Stubborn", {
  make: Effect.fnUntraced(function*({ unit: { goal, radius, speed, ...at } }: Props) {
    const place = yield* Node2D.place(at)
    yield* Avoidance.unit({ radius })
    yield* Node.process(Effect.gen(function*() {
      const { x, y } = yield* place.get, delta = yield* Node.delta
      const dx = goal.x - x, dy = goal.y - y, far = Math.sqrt(dx * dx + dy * dy), part = far <= speed * delta ? 1 : speed * delta / far
      if (far > 0) yield* place.update(now => ({ ...now, x: part === 1 ? goal.x : x + dx * part, y: part === 1 ? goal.y : y + dy * part }))
    }))
    return { pose: place.get }
  })
}) {}

class Root extends Node.Service<Root>()("Root", {
  make: Effect.fnUntraced(function*({ units, rows }: Pick<Scene, "units" | "rows">) {
    const map = rows && Nav.grid(rows), all: { readonly pose: Effect.Effect<Node2D.Pose> }[] = []
    for (const [i, unit] of units.entries()) all.push(yield* (unit.stubborn ? Stubborn : Walker).add(`unit${i}`, { unit, map }))
    return { poses: Effect.all(all.map(({ pose }) => pose)) }
  })
}) {}
const Game = Node.simulation(Root)

type Frames = { x: number; y: number }[][]
const open = ({ units, rows, rate }: Scene, resume?: string) =>
  Session.run(Game, { props: { units, ...(rows && { rows }) }, dt: 1 / rate, ...(resume !== undefined && { resume }) })
const run = Effect.fnUntraced(function*(session: Effect.Success<ReturnType<typeof open>>, ticks: number) {
  const frames: Frames = []
  for (let i = 0; i < ticks; i++) {
    yield* session.tick()
    frames.push(session.read(root => root.poses).map(({ x, y }) => ({ x, y })))
  }
  return frames
})

/** Positions of all units, in the order of scene.units, after each tick. frames[0] is after tick 1. */
export const play = (scene: Scene): Frames =>
  Effect.runSync(Effect.scoped(Effect.flatMap(open(scene), session => run(session, scene.ticks))))

/** The same, but it saves a checkpoint at tick `at`, loads it in a fresh session, and goes on from there. */
export const resume = (scene: Scene, at: number): Frames => Effect.runSync(Effect.gen(function*() {
  const [before, saved] = yield* Effect.scoped(Effect.gen(function*() {
    const session = yield* open(scene), frames = yield* run(session, at)
    return [frames, session.checkpoint()] as const
  }))
  const after = yield* Effect.scoped(Effect.flatMap(open(scene, saved), session => run(session, scene.ticks - at)))
  return [...before, ...after]
}))
