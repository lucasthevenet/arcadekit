/** Units that steer around each other, as a game sees them. The rules are those of design/avoidance/DESIGN.md. */
import { Context, Effect, Exit } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Nav } from "arcadekit/navigation"
import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
import { Spatial2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { load, save } from "../src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../src/internal/kernel/game.js"
import { program } from "../src/internal/kernel/program.js"
import type { State } from "../src/internal/kernel/records.js"
import { does, everywhere, quiet } from "./everywhere.ts"

type Point = Vec2.Vec2
const p = Vec2.make
const far = Vec2.distance
const Pad = Input.actions("Pad", { Go: Input.button() })

/** A map. `#` is a wall, a dot is a floor, and a number is a floor that costs so much. */
const plan = (...rows: readonly string[]) =>
  Nav.grid(rows.map(row => [...row].map(cell => cell === "#" ? 0 : cell === "." ? 1 : Number(cell))))
const passage = plan("...###...", "...###...", ".........", "...###...", "...###...")

interface Self {
  readonly unit: Avoidance.Unit
  readonly at: Point
  readonly tick: number
  readonly radius: number
  /** The path that it is on. It has none at first. */
  readonly route: Node.State<readonly Point[] | null>
}
/** What a unit does in a tick. It moves by the velocity that this gives, and stands if it gives none. */
type Go = (self: Self) => Effect.Effect<Point | Avoidance.Step | undefined>
interface Props {
  readonly at: Point
  readonly radius?: number
  readonly groups?: number
  /** How fast its time goes in a tick. */
  readonly pace?: (tick: number) => number
  readonly go?: Go
  /** It has a turn in each of this many ticks. */
  readonly every?: number
}

/** It is there and asks nobody. */
const stands: Go = () => Effect.undefined
/** It moves by itself and asks nobody, as a player does. */
const charges = (velocity: Point): Go => () => Effect.succeed(velocity)
const steers = (wanted: Point, limits?: Avoidance.Limits): Go => ({ unit }) => unit.steer(wanted, limits)
/** It walks to a place as the guard of the document does, and searches again when it is lost. */
const walks = (goal: Point, { speed = 2, map }: { readonly speed?: number; readonly map?: Nav.Grid } = {}): Go =>
  ({ unit, at, radius, route }) => Effect.gen(function*() {
    const search = () => {
      const found = map && Nav.findPath(map, at, goal, { radius })
      return found ? found._tag === "Found" ? found.path : [at] : [goal]
    }
    const path = (yield* route.get) ?? search(), step = yield* unit.follow(path, { speed, ...(map && { map }) })
    yield* route.set(step.lost ? search() : path)
    return step
  })
const until = (tick: number, go: Go, then: Go): Go => self => self.tick < tick ? go(self) : then(self)

class Camp extends Node.Service<Camp>()("Camp", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ at, radius = 0.4, groups, pace, go = stands, every, alone }: Props & { readonly alone: boolean }) {
    const place = yield* Node2D.place(at), unit = yield* Avoidance.unit({ radius, ...(groups !== undefined && { groups }) })
    const route = yield* Node.state<readonly Point[] | null>(null), said = yield* Node.state<Point | Avoidance.Step | null>(null)
    if (pace) yield* Node.timeScale(Effect.map(Node.tick, pace))
    if (every) yield* Spatial2D.awakeNear(Camp, [{ within: 1e6, every }])
    const step = Effect.gen(function*() {
      const pose = yield* place.get, delta = yield* Node.delta
      const answer = yield* go({ unit, at: p(pose.x, pose.y), tick: yield* Node.tick, radius, route })
      yield* said.set(answer ?? null)
      if (!answer) return
      const { x, y } = "velocity" in answer ? answer.velocity : answer
      yield* place.set({ ...pose, x: pose.x + x * delta, y: pose.y + y * delta })
    })
    if (alone) yield* Node.process(step)
    return {
      step,
      now: Effect.map(Effect.all([place.get, said.get]), ([{ x, y }, said]) => ({
        x, y, velocity: said && ("velocity" in said ? said.velocity : said),
        arrived: said !== null && "arrived" in said && said.arrived, lost: said !== null && "lost" in said && said.lost
      }))
    }
  })
}) {}
type Seen = Effect.Success<Effect.Success<ReturnType<typeof Walker.add>>["now"]>
type Frames = readonly (readonly Seen[])[]

/** All of these units in one game. With an order, the root lets them go one after the other. Else each has its own process. */
const crowd = (units: readonly Props[], order?: "forwards" | "backwards") => {
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.gen(function*() {
      const all: Effect.Success<ReturnType<typeof Walker.add>>[] = []
      if (units.some(({ every }) => every)) yield* Camp.add("Camp")
      for (const [i, unit] of units.entries()) all.push(yield* Walker.add(`unit${i}`, { ...unit, alone: !order }))
      if (order) yield* Node.process(Effect.forEach(order === "forwards" ? all : all.toReversed(), it => it.step, { discard: true }))
      return { all: Effect.all(all.map(it => it.now)) }
    })
  }) {}
  return { Root, game: Node.simulation(Root) }
}

/** What the root of a game offers after each tick. */
function through<Root, A>(
  game: AnyGame<any>, _root: { readonly Service: Root }, ticks: number, what: (root: Root) => Effect.Effect<A, never, Node.Current>,
  { services = Context.empty(), dt = 1 / 60 }: { readonly services?: Context.Context<never>; readonly dt?: number } = {}
): readonly A[] {
  const running = program(game, { services, dt })
  let state: State = running.start([], 1)
  return Array.from({ length: ticks }, () => {
    state = running.tick(state, { players: [], frames: {} })
    return (state.game as unknown as Node.View<Root>).read(what)
  })
}
const play = (units: readonly Props[], ticks: number, order?: "forwards" | "backwards", dt?: number): Frames => {
  const { game, Root } = crowd(units, order)
  return through(game, Root, ticks, root => root.all, dt === undefined ? {} : { dt })
}

/**
 * A machine plays the next tick with the button pressed and then without it, as after a wrong guess, and goes on from both.
 * Without it, it gets the same bytes as one that loads the save.
 */
function corrected(game: AnyGame<any>, ticks: number) {
  const open = () => program(game, { services: Context.empty() }), on = open(), other = open()
  let from: State = on.start(does().players, 1)
  for (let i = 0; i < ticks; i++) from = on.tick(from, does())
  const wrong = on.tick(from, does(Pad.Go)), right = on.tick(from, does()), fresh = other.tick(load(other, save(on, from)), does())
  expect(save(on, right)).toBe(save(other, fresh))
  const wronger = save(on, on.tick(wrong, does())), after = save(on, on.tick(right, does()))
  expect(after).toBe(save(other, other.tick(fresh, does())))
  expect(after).not.toBe(wronger)
}

/** How deep two of them ever were in each other. */
const overlap = (frames: readonly (readonly Point[])[], radii: (i: number) => number = () => 0.4) => {
  let deep = 0
  for (const frame of frames) frame.forEach((a, i) => {
    for (let j = 0; j < i; j++) deep = Math.max(deep, radii(i) + radii(j) - far(a, frame[j]!))
  })
  return deep
}
/** How deep one of them ever was in a wall, or outside of the map. */
const inWall = (frames: readonly (readonly Point[])[], { rows }: Nav.Grid, radii: (i: number) => number = () => 0.4) => {
  let deep = 0
  const right = rows[0]!.length - 0.5, bottom = rows.length - 0.5
  for (const frame of frames) frame.forEach(({ x, y }, i) => {
    let room = Math.min(x + 0.5, y + 0.5, right - x, bottom - y)
    rows.forEach((row, v) => row.forEach((cost, u) => {
      if (cost === 0) room = Math.min(room, Math.hypot(Math.max(Math.abs(x - u) - 0.5, 0), Math.max(Math.abs(y - v) - 0.5, 0)))
    }))
    deep = Math.max(deep, radii(i) - room)
  })
  return deep
}
/** The first tick from which something is true, or never. */
const since = (frames: Frames, test: (frame: readonly Seen[]) => boolean) => {
  const last = frames.findLastIndex(frame => !test(frame))
  return last === frames.length - 1 ? Infinity : last + 1
}
/** How far a unit ever was from the line y = 0. */
const aside = (frames: Frames, i: number) => Math.max(...frames.map(frame => Math.abs(frame[i]!.y)))
/** What is left to rounding, where units touch. */
const Hair = 1e-9
/** Where something is, without what is left to rounding. */
const spot = ({ x, y }: Point) => p(Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6)
const ring = (count: number, size: number): readonly Props[] => Array.from({ length: count }, (_, i) => {
  const at = Vec2.scale(Vec2.fromAngle(i / count * 2 * Math.PI), size)
  return { at, go: walks(Vec2.scale(at, -1)) }
})

/** Units of all sizes on a map that want to go somewhere else all the time, and do not care who is there. */
function rush(seed: number, { count, width, height, walls, radius, fastest, paces = [1] }: {
  readonly count: number; readonly width: number; readonly height: number; readonly walls: number; readonly fastest: number
  readonly radius: (draw: () => number) => number
  readonly paces?: readonly number[]
}) {
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const map = Nav.grid(Array.from({ length: height }, () => Array.from({ length: width }, () => draw() < walls ? 0 : 1)))
  const units: (Props & { readonly radius: number; readonly speed: number })[] = []
  for (let tries = 0; tries < 5000 && units.length < count; tries++) {
    const at = p(draw() * width - 0.5, draw() * height - 0.5), size = radius(draw)
    if (units.some(it => far(it.at, at) < it.radius + size) || inWall([[at]], map, () => size) > 0) continue
    const speed = 0.5 + draw() * fastest, pace = paces[Math.floor(draw() * paces.length)]!
    const wanted = Array.from({ length: 40 }, () => Vec2.scale(Vec2.normalize(p(draw() * width - at.x, draw() * height - at.y)), draw() < 0.1 ? 0 : speed))
    units.push({
      at, radius: size, speed, ...(pace !== 1 && { pace: tick => tick % 50 < 10 ? 0 : pace }),
      go: ({ unit, tick }) => unit.steer(wanted[Math.floor(tick / 7) % 40]!, { speed, map })
    })
  }
  expect(units.length).toBeGreaterThan(count * 0.7)
  return { units, map, radii: (i: number) => units[i]!.radius }
}
const mixed = (draw: () => number) => 0.15 + draw() * draw()

describe("a crowd", () => {
  const scenes = {
    "among walls": { count: 40, width: 14, height: 10, walls: 0.1, radius: mixed, fastest: 6 },
    "of small ones around large ones": { count: 60, width: 14, height: 10, walls: 0, radius: (draw: () => number) => 0.15 + draw() * draw() * 2.5, fastest: 4 },
    "each in a time of its own": { count: 50, width: 14, height: 10, walls: 0.05, radius: mixed, fastest: 6, paces: [0.1, 1, 4] }
  }
  it.each(Object.entries(scenes))("%s never overlaps and enters no wall, whatever each one wants", (_, scene) => {
    for (const [seed, dt] of [[1, 1 / 60], [2, 1 / 60], [3, 1 / 10]] as const) {
      const { units, map, radii } = rush(seed, scene), frames = play(units, 110, undefined, dt)
      expect(overlap(frames, radii)).toBeLessThan(Hair)
      expect(inWall(frames, map, radii)).toBeLessThan(Hair)
      expect(Math.max(...frames.flatMap(frame => frame.map(({ velocity }, i) => velocity ? Vec2.length(velocity) / units[i]!.speed : 0)))).toBeLessThan(1 + Hair)
    }
  })

  it("that presses on a large unit from all sides does not get into it, however fast that goes", () => {
    const small = Array.from({ length: 30 }, (_, i): Props => ({
      at: Vec2.scale(Vec2.fromAngle(i / 30 * 2 * Math.PI), 2.25), radius: 0.2,
      go: ({ unit, at }) => unit.steer(Vec2.scale(Vec2.normalize(Vec2.scale(at, -1)), 2))
    }))
    const large: Go = ({ unit, tick }) => unit.steer(Vec2.scale(Vec2.fromAngle(Math.floor(tick / 7) * 2.4), 40))
    const frames = play([{ at: p(0, 0), radius: 2, go: large }, ...small], 120)
    expect(overlap(frames, i => i === 0 ? 2 : 0.2)).toBeLessThan(Hair)
  })

  it("that crosses another one gets where it wants to", () => {
    const lines = Array.from({ length: 24 }, (_, i) => ({ along: -4 - Math.floor(i / 8) * 1.2, side: (Math.floor(i / 2) % 4) * 1.2 - 1.8 }))
    const goals = lines.map(({ along, side }, i) => i % 2 ? p(-1.7 * along, side * 1.7) : p(side * 1.7, -1.7 * along))
    const frames = play(lines.map(({ along, side }, i) => ({ at: i % 2 ? p(along, side) : p(side, along), go: walks(goals[i]!) })), 700)
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(frames.at(-1)!.filter((at, i) => far(at, goals[i]!) < 0.001 && at.arrived)).toHaveLength(24)
  })
})

describe("two units", () => {
  const there = { at: p(-5, 0), go: walks(p(5, 0)) }, back = { at: p(5, 0), go: walks(p(-5, 0)) }

  it("that meet head on both go to the right, and each goes aside half as far as one that does it alone", () => {
    const pair = play([there, back], 420)
    expect(overlap(pair)).toBeLessThan(Hair)
    for (const [a, b] of pair) {
      expect(a!.x).toBeCloseTo(-b!.x, 9)
      expect(a!.y).toBeCloseTo(-b!.y, 9)
      // To the right as seen with y up.
      expect(a!.y).toBeLessThanOrEqual(0)
    }
    expect(pair.at(-1)!.map(it => it.arrived)).toEqual([true, true])
    const alone = play([there, { ...back, go: charges(p(-2, 0)) }], 420)
    expect(overlap(alone)).toBeLessThan(Hair)
    expect(aside(alone, 0)).toBeGreaterThan(1.5 * aside(pair, 0))
  })

  it.each([["stands", p(0, 0), 0], ["comes", p(-3, 0), 5], ["comes faster than the other one can go", p(-6, 0), 8]] as const)(
    "of which one never asks and %s leave all of it to the other one", (_, velocity, from) => {
      const frames = play([there, { at: p(from, 0), go: charges(velocity) }], 420)
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(aside(frames, 1)).toBe(0)
      expect(spot(frames.at(-1)![0]!)).toEqual(p(5, 0))
    })

  it("of which one moved by itself and then asks do not overlap", () => {
    // It is right behind the other one, which brakes in the tick in which it asks.
    const dashes = until(3, charges(p(20, 0)), steers(p(20, 0))), brakes = until(3, steers(p(20, 0)), steers(p(1, 0)))
    expect(overlap(play([{ at: p(-0.85, 0), go: dashes }, { at: p(0, 0), go: brakes }], 60))).toBeLessThan(Hair)
  })

  it("that start in each other come apart, and each goes half of the way", () => {
    const rests = steers(Vec2.zero, { speed: 2 }), frames = play([{ at: p(0, 0), go: rests }, { at: p(0.3, 0.4), go: rests }], 120)
    const [a, b] = frames.at(-1)!
    expect(far(a!, b!)).toBeCloseTo(0.8, 6)
    expect(a!.x + b!.x).toBeCloseTo(0.3, 9)
    expect(a!.y + b!.y).toBeCloseTo(0.4, 9)
    const [stays, goes] = play([{ at: p(0, 0) }, { at: p(0.3, 0.4), go: rests }], 120).at(-1)!
    expect(stays).toMatchObject({ x: 0, y: 0 })
    expect(far(stays!, goes!)).toBeCloseTo(0.8, 6)
  })

  it("on one spot come apart, and so do more", () => {
    for (const count of [2, 5]) {
      const units = Array.from({ length: count }, () => ({ at: p(3, 3), go: steers(Vec2.zero, { speed: 2 }) }))
      expect(overlap(play(units, 180).slice(-1))).toBeLessThan(1e-6)
    }
  })
})

describe("a player who never asks", () => {
  it("crosses the middle of a crowd that walks", () => {
    for (const [late, line] of [[0, 0], [0, -0.4], [0.7, 0.8]] as const) {
      const walkers = Array.from({ length: 30 }, (_, i) => {
        const x = (i % 5 - 2) * 1.6, y = -6 - Math.floor(i / 5) * 1.6
        return { at: p(x, y), go: walks(p(x, y + 28)) }
      })
      // Its middle is at y = 0 after 5 seconds, and so is the player at x = 0.
      const frames = play([{ at: p(late - 15, line), go: charges(p(3, 0)) }, ...walkers], 400)
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(frames.at(-1)![0]!.y).toBe(line)
    }
  })

  it("is never walked into, whatever the units want", () => {
    const count = 10, turns = 40
    for (const seed of [1, 2, 3]) {
      const { units, radii } = rush(seed, { count: 30, width: 12, height: 9, walls: 0, radius: mixed, fastest: 20 })
      const players = Array.from({ length: count }, (_, i): Props => {
        const velocity = Vec2.scale(Vec2.fromAngle(i * 2.4), 1 + i % 5)
        const go: Go = ({ tick }) => Effect.succeed(Vec2.scale(velocity, Math.floor(tick / turns) % 2 ? -1 : 1))
        return { at: p(i % 5 * 2.5 + 0.5, Math.floor(i / 5) * 4 + 2), radius: 0.5, go }
      })
      const frames = play([...players, ...units], 200)
      // Whoever would have been clear of a player by standing still is clear of it, but for the tick in which that turns.
      let deep = 0
      for (let t = 2; t < frames.length; t++) if ((t + 1) % turns > 0) units.forEach((_, i) => {
        for (let k = 0; k < count; k++) {
          const both = radii(i) + 0.5, player = frames[t]![k]!
          if (far(frames[t - 1]![count + i]!, player) >= both) deep = Math.max(deep, both - far(frames[t]![count + i]!, player))
        }
      })
      expect(deep).toBeLessThan(Hair)
    }
  })

  it("is reached by a unit that chases it, and may stop at any time", () => {
    for (const [from, pace, speed] of [[p(-3, 0), 6, 7], [p(-4, 1), 3, 4], [p(0, 5), 3, 4], [p(5, 0), 2, 3]] as const) {
      const chases: Go = ({ unit, at, tick }) =>
        unit.steer(Vec2.scale(Vec2.normalize(p(pace * Math.min(tick - 1, 900) / 60 - at.x, -at.y)), speed))
      const frames = play([{ at: p(0, 0), go: until(901, charges(p(pace, 0)), stands) }, { at: from, go: chases }], 930)
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(Math.min(...frames.slice(0, 900).map(([a, b]) => far(a!, b!)))).toBeLessThan(0.9)
    }
  })

  it("drives a unit back that has no room beside it, as fast as it comes", () => {
    const map = plan("........................")
    for (const pace of [1, 1.5, 1.9]) {
      const frames = play([{ at: p(0, 0), go: charges(p(pace, 0)) }, { at: p(6, 0), go: steers(p(-0.5, 0), { speed: 2, map }) }], 480)
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(frames.at(-1)![1]!.x).toBeGreaterThan(6)
    }
  })
})

describe("what a unit knows of the others", () => {
  it("is the last commit, so it does not matter who goes first", () => {
    const units = [...ring(10, 5), { at: p(-9, 1), go: charges(p(3, 0)) }, { at: p(0, -8), go: until(100, stands, walks(p(0, 8))) }]
    const frames = play(units, 420, "forwards")
    expect(play(units, 420, "backwards")).toEqual(frames)
    expect(play(units, 420)).toEqual(frames)
    expect(overlap(frames)).toBeLessThan(Hair)
  })

  it("is how fast they go, also of one that is carried", () => {
    class Seat extends Node.Service<Seat>()("Seat", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 1 })
        yield* Avoidance.unit({ radius: 0.4 })
        return { at: place.get }
      })
    }) {}
    class Cart extends Node.Service<Cart>()("Cart", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 6, y: -1 }), seat = yield* Seat.add("Seat")
        yield* Node.process(Effect.flatMap(Node.delta, delta => place.update(now => ({ ...now, x: now.x - 5 * delta }))))
        return { at: Effect.zipWith(place.get, seat.at, (a, b) => p(a.x + b.x, a.y + b.y)) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const cart = yield* Cart.add("Cart"), walker = yield* Walker.add("Walker", { at: p(-4, 0), go: walks(p(4, 0)), alone: true })
        return { both: Effect.all([walker.now, cart.at]) }
      })
    }) {}
    const frames = through(Node.simulation(Root), Root, 300, root => root.both)
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(spot(frames.at(-1)![0]!)).toEqual(p(4, 0))
  })

  it("is not that one goes who was put somewhere else", () => {
    // It comes right at the walker, 5 in one tick, and ends beside its way.
    const leaps: Go = ({ tick }) => Effect.succeed(tick === 60 ? p(0, -300) : undefined)
    const asks: Go = self => self.tick === 60 ? Effect.as(self.unit.steer(Vec2.zero, { speed: 2 }), p(0, -300)) : self.unit.steer(Vec2.zero, { speed: 2 })
    for (const go of [leaps, asks]) {
      const frames = play([{ at: p(-2, 0), go: walks(p(6, 0)) }, { at: p(0, 7), go }], 300)
      expect(frames.at(-1)!.map(spot)).toEqual([p(6, 0), p(0, 2)])
      expect(aside(frames, 0)).toBe(0)
    }
  })

  it("is that one goes who is so fast because it was told to", () => {
    const fast = { at: p(-15, 0), radius: 0.1, go: walks(p(15, 0), { speed: 30 }) }, there = (frames: Frames) => since(frames, ([it]) => it!.arrived)
    const alone = there(play([fast], 200)), beside = there(play([fast, { at: p(0, 3), go: stands }], 200))
    expect(beside).toBeLessThan(alone + 15)
  })

  it("is what happened in its own history, also after another one ran", () => {
    class Post extends Node.Service<Post>()("Post", {
      make: Effect.gen(function*() { yield* Node2D.place({ x: 1.5, y: 0.1 }); yield* Avoidance.unit({ radius: 0.4 }) })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const posts = yield* Node.group("Posts", Post)
        yield* posts.spawn()
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => posts.free(() => true))
        yield* Walker.add("Walker", { at: p(0, 0), go: walks(p(5, 0)), alone: true })
      })
    }) {}
    corrected(Node.simulation(Root, { input: [Pad], players: 1 }), 1)
  })
})

describe("units with fewer turns", () => {
  it.each([4, 8])("walk through each other as others do, with a turn in each %sth tick", every => {
    const units = ring(8, 5), all = play(units, 700), some = play(units.map(it => ({ ...it, every })), 700)
    expect(overlap(some)).toBeLessThan(Hair)
    some.at(-1)!.forEach((at, i) => expect(far(at, Vec2.scale(units[i]!.at, -1))).toBeLessThan(0.05))
    const there = (frames: Frames) => since(frames, frame => frame.every(it => it.arrived))
    expect(there(some)).toBeLessThan(there(all) * 1.3)
  })

  it("are made way for as if they had all of their turns", () => {
    const meets = (every?: number) => play([{ at: p(-5, 0), go: walks(p(5, 0)) }, { at: p(5, 0), go: walks(p(-5, 0)), ...(every && { every }) }], 420)
    const all = meets(), some = meets(4)
    expect(overlap(some)).toBeLessThan(Hair)
    // Both go aside by as much, and neither shies away from a sudden dash.
    for (const i of [0, 1]) expect(Math.abs(aside(some, i) - aside(all, i))).toBeLessThan(0.1)
    const turns = (frames: Frames) => frames.slice(1).filter((frame, i) => far(frame[0]!.velocity ?? p(0, 0), frames[i]![0]!.velocity ?? p(0, 0)) > 0.5).length
    expect(turns(some)).toBeLessThanOrEqual(turns(all) + 2)
  })

  it.each([[7, 8], [8, 8], [5, 12], [10, 12]])("that ask nobody are seen to come, at a speed of %s with a turn in each %sth tick", (speed, every) => {
    // It gets further in one turn than it is wide, and is no less on its way for that.
    const frames = play([{ at: p(-10, 0), go: charges(p(speed, 0)), every }, { at: p(0, -20 / speed - 0.2), go: steers(p(0, 2), { speed: 3 }) }], 300)
    const nearest = Math.min(...frames.map(([, walker], tick) => far(walker!, p(-10 + speed * (tick + 1) / 60, 0))))
    expect(nearest).toBeGreaterThan(0.8 - Hair)
  })

  it("go as fast as what carries them, with whatever they walk on top of it", () => {
    const meets = (every: number | undefined, walk: number) => {
      class Rider extends Node.Service<Rider>()("Rider", {
        make: Effect.gen(function*() {
          const place = yield* Node2D.place({ x: 0, y: 0 })
          yield* Avoidance.unit({ radius: 0.4 })
          if (every) yield* Spatial2D.awakeNear(Camp, [{ within: 1e6, every }])
          yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + walk * dt }))))
        })
      }) {}
      class Cart extends Node.Service<Cart>()("Cart", {
        make: Effect.gen(function*() {
          const place = yield* Node2D.place({ x: -10, y: 0 })
          yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 2 * dt }))))
          yield* Rider.add("Rider")
        })
      }) {}
      class Root extends Node.Service<Root>()("Root", {
        make: Effect.gen(function*() {
          yield* Camp.add("Camp")
          yield* Cart.add("Cart")
          return { now: (yield* Walker.add("Walker", { at: p(0, -20 / (2 + walk) - 0.2), go: steers(p(0, 2), { speed: 3 }), alone: true })).now }
        })
      }) {}
      return through(Node.simulation(Root), Root, 400, root => root.now)
    }
    const sudden = (frames: readonly Seen[]) => frames.slice(1).filter((it, i) => far(it.velocity ?? p(0, 0), frames[i]!.velocity ?? p(0, 0)) > 0.5).length
    expect(spot(meets(4, 0).at(-1)!)).toEqual(spot(meets(undefined, 0).at(-1)!))
    // Who walks as well is seen at the places of its turns, but nobody takes it for one that stops and starts.
    expect(sudden(meets(4, 1))).toBeLessThan(sudden(meets(undefined, 1)) + 8)
  })
})

describe("no obstacle", () => {
  it("is a unit of another group, unless both accept each other", () => {
    const pass = (a?: number, b?: number) => {
      const frames = play([
        { at: p(-3, 0), go: walks(p(3, 0)), ...(a !== undefined && { groups: a }) },
        { at: p(3, 0), go: walks(p(-3, 0)), ...(b !== undefined && { groups: b }) }
      ], 240)
      expect(frames.at(-1)!.map(it => it.arrived)).toEqual([true, true])
      return aside(frames, 0) === 0 && aside(frames, 1) === 0
    }
    expect(pass(Groups.make(1, 1), Groups.make(2, 2))).toBe(true)
    expect(pass(Groups.make(1, 3), Groups.make(2, 2))).toBe(true)
    expect(pass(Groups.make(1, 2), Groups.make(2, 1))).toBe(false)
    expect(pass(Groups.make(1, 1), Groups.make(1, 1))).toBe(false)
    expect(pass()).toBe(false)
  })

  it("is what carries a unit, or what it carries, but both are one for the others", () => {
    class Gunner extends Node.Service<Gunner>()("Gunner", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 1 }), unit = yield* Avoidance.unit({ radius: 0.5 }), told = yield* Node.state(Vec2.zero)
        yield* Node.process(Effect.flatMap(unit.steer(Vec2.zero, { speed: 2 }), told.set))
        return { at: place.get, told: told.get }
      })
    }) {}
    class Tank extends Node.Service<Tank>()("Tank", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: -4, y: 0 }), unit = yield* Avoidance.unit({ radius: 1 }), gunner = yield* Gunner.add("Gunner")
        yield* Node.process(Effect.gen(function*() {
          const { velocity } = yield* unit.follow([p(4, 0)], { speed: 2 }), delta = yield* Node.delta
          yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
        }))
        return { all: Effect.map(Effect.all([place.get, gunner.at, gunner.told]), ([a, b, told]) => ({ at: p(a.x, a.y), gunner: p(a.x + b.x, a.y + b.y), told })) }
      })
    }) {}
    class Alone extends Node.Service<Alone>()("Alone", { make: Effect.gen(function*() { return { all: (yield* Tank.add("Tank")).all } }) }) {}
    const alone = through(Node.simulation(Alone), Alone, 250, root => root.all)
    expect(alone.every(({ at, told }) => at.y === 0 && told.x === 0 && told.y === 0)).toBe(true)
    expect(alone.findIndex(({ at }) => at.x === 4)).toBeLessThanOrEqual(240)

    class Met extends Node.Service<Met>()("Met", {
      make: Effect.gen(function*() {
        const tank = yield* Tank.add("Tank"), walker = yield* Walker.add("Walker", { at: p(4, 1.2), go: walks(p(-6, 1.2)), alone: true })
        return { all: Effect.zipWith(tank.all, walker.now, ({ at, gunner }, walker) => [at, gunner, walker]) }
      })
    }) {}
    const met = through(Node.simulation(Met), Met, 500, root => root.all)
    expect(overlap(met.map(([tank, , walker]) => [tank!, walker!]), i => [1, 0.4][i]!)).toBeLessThan(Hair)
    expect(overlap(met.map(([, gunner, walker]) => [gunner!, walker!]), i => [0.5, 0.4][i]!)).toBeLessThan(Hair)
    expect(spot(met.at(-1)![2]!)).toEqual(p(-6, 1.2))
  })

  it("is a unit that ended, from the next tick on, whoever goes first", () => {
    const [frames, same] = [true, false].map(endsFirst => {
      class Root extends Node.Service<Root>()("Root", {
        make: Effect.gen(function*() {
          const walker = yield* Walker.add("Walker", { at: p(0, 0), go: walks(p(8, 0), { map: plan(".........") }), alone: false })
          const posts = yield* Node.group("Posts", Walker)
          yield* posts.spawn({ at: p(4, 0), alone: false })
          yield* Node.process(Effect.gen(function*() {
            const end = (yield* Node.tick) === 200 ? posts.free() : Effect.void
            yield* Effect.all(endsFirst ? [end, walker.step] : [walker.step, end])
          }))
          return { walker: walker.now }
        })
      }) {}
      return through(Node.simulation(Root), Root, 420, root => root.walker)
    })
    expect(same).toEqual(frames)
    expect(frames![199]!.x).toBeLessThanOrEqual(3.2)
    expect(frames!.at(-1)).toMatchObject({ x: 8, arrived: true })
  })
})

describe("on the ground of a game in 3D", () => {
  class Person extends Node.Service<Person>()("Person", {
    make: Effect.fnUntraced(function*({ at, to, height }: { readonly at: Point; readonly to: Point; readonly height: number }) {
      const place = yield* Node3D.place({ x: at.x, y: height, z: at.y }), unit = yield* Avoidance.unit({ radius: 0.4 })
      yield* Node.process(Effect.gen(function*() {
        const { velocity } = yield* unit.follow([to], { speed: 2 }), delta = yield* Node.delta
        yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, z: now.z + velocity.y * delta }))
      }))
      return { at: place.get }
    })
  }) {}
  const people = (units: readonly { readonly at: Point; readonly height?: number }[], ticks: number) => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const all: Effect.Success<ReturnType<typeof Person.add>>[] = []
        for (const [i, { at, height = 0 }] of units.entries()) all.push(yield* Person.add(`person${i}`, { at, to: Vec2.scale(at, -1), height }))
        return { all: Effect.all(all.map(it => it.at)) }
      })
    }) {}
    return through(Node.simulation(Root), Root, ticks, root => root.all)
  }

  it("units go as in 2D, with z for y", () => {
    const units = ring(8, 4)
    expect(people(units, 400).map(frame => frame.map(({ x, z }) => ({ x, y: z })))).toEqual(play(units, 400).map(frame => frame.map(({ x, y }) => ({ x, y }))))
  })

  it("those mind each other whose heights differ by no more than both radii", () => {
    const pass = (height: number) => {
      const frames = people([{ at: p(-3, 0) }, { at: p(3, 0), height }], 240)
      expect(frames.every(([a, b]) => a!.y === 0 && b!.y === height)).toBe(true)
      return frames.every(([a, b]) => a!.z === 0 && b!.z === 0)
    }
    expect([0, 0.79, 0.81, -0.79, -0.81].map(pass)).toEqual([false, false, true, false, true])
  })
})

describe("a velocity", () => {
  const told = (props: Omit<Props, "at">) => play([{ at: p(0, 0), ...props }], 1)[0]![0]!.velocity!
  it("is as wanted for a unit alone, but never above its speed", () => {
    expect(told({ go: steers(p(3, 4)) })).toEqual(p(3, 4))
    expect(told({ go: steers(p(1, 0), { speed: 3 }) })).toEqual(p(1, 0))
    const { x, y } = told({ go: steers(p(30, 40), { speed: 5 }) })
    expect(x).toBeCloseTo(3, 9)
    expect(y).toBeCloseTo(4, 9)
  })

  it("is up to its speed for one that makes way, which is what it wants if it says nothing else", () => {
    const met = (limits?: Avoidance.Limits) => play([{ at: p(0, 0), go: steers(Vec2.zero, limits) }, { at: p(-4, 0), go: charges(p(2, 0)) }], 100)
    expect(met().every(([it]) => it!.x === 0 && it!.y === 0)).toBe(true)
    expect(overlap(met({ speed: 2 }))).toBeLessThan(Hair)
  })

  it("is per second of the time of its unit", () => {
    for (const pace of [0.25, 0.5, 3]) {
      const frames = play([{ at: p(0, 0), pace: () => pace, go: walks(p(4, 0)) }], 600)
      expect(frames[0]![0]!.velocity).toEqual(p(2, 0))
      expect(frames[9]![0]!.x).toBeCloseTo(pace * 2 * 10 / 60, 9)
      expect(spot(frames.at(-1)![0]!)).toEqual(p(4, 0))
    }
  })

  it("is none while its time stands still, and then the unit is in the way", () => {
    const units = [
      { at: p(-3, 0), go: walks(p(3, 0)) },
      { at: p(0, 0), pace: (tick: number) => tick < 300 ? 0 : 1, go: steers(p(0, 1)) }
    ]
    const frames = play(units, 420), asked = play(units, 299, "forwards")
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(frames[298]!.map(spot)).toEqual([p(3, 0), Vec2.zero])
    expect(frames.at(-1)![1]!.y).toBeCloseTo(121 / 60, 9)
    expect(asked.every(([, it]) => it!.velocity!.x === 0 && it!.velocity!.y === 0)).toBe(true)
    expect(overlap(asked)).toBeLessThan(Hair)
  })

  it("is none in the tick in which a unit joined, and the same one each time that it asks", () => {
    class Guest extends Node.Service<Guest>()("Guest", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 0, y: 0 })
        return { ask: (yield* Avoidance.unit({ radius: 0.4 })).steer(p(4, 0)) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const guests = yield* Node.group("Guests", Guest), told = yield* Node.state<readonly Point[]>([])
        yield* Walker.add("Other", { at: p(1.5, 0.1), alone: true })
        yield* Node.process(Effect.gen(function*() {
          if ((yield* Node.tick) === 3) yield* guests.spawn()
          for (const guest of yield* guests.all) yield* told.set([yield* guest.ask, yield* guest.ask])
        }))
        return { told: told.get }
      })
    }) {}
    const told = through(Node.simulation(Root), Root, 6, root => root.told).slice(2)
    expect(told.map(([one, two]) => one!.x === two!.x && one!.y === two!.y)).toEqual([true, true, true, true])
    expect(told.map(([one]) => Vec2.length(one!) > 0)).toEqual([false, true, true, true])
  })

  it("is none at a speed of 0", () => {
    expect(told({ go: ({ unit }) => unit.follow([p(3, 0)], { speed: 0 }) })).toEqual(Vec2.zero)
  })

  it("leads into and through no wall, however far it goes in one tick", () => {
    // One for each direction, and none of them minds the others.
    const map = plan(".....", ".....", "###..", ".....", "..#.."), units = Array.from({ length: 180 }, (_, i): Props => {
      const { x, y } = Vec2.fromAngle(i * 2 / 180 * Math.PI)
      return { at: p(3, 3), radius: 0.1, groups: 0, go: ({ unit, tick }) => unit.steer(tick % 2 ? p(120 * x, 120 * y) : p(-120 * y, 120 * x), { map }) }
    })
    const frames = play(units, 6), steps = frames.slice(1).flatMap((frame, t) =>
      Array.from({ length: 10 }, (_, k) => frame.map((to, i) => Vec2.lerp(frames[t]![i]!, to, (k + 1) / 10))))
    expect(inWall([frames[0]!, ...steps], map, () => 0.1)).toBeLessThan(Hair)
  })

  it("leads out of the map on no side, and into no corner", () => {
    const map = plan("...", "...", "...")
    for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
      const { x: u, y: v } = play([{ at: p(1, 1), radius: 0.3, go: steers(p(4 * x, 4 * y), { map }) }], 60).at(-1)![0]!
      expect(u).toBeCloseTo(1 + 1.2 * x, 9)
      expect(v).toBeCloseTo(1 + 1.2 * y, 9)
    }
  })
})

describe("in a passage of one cell", () => {
  const host = (at: Point) => ({ at, go: walks(at, { map: passage }) }), passer = { at: p(1, 2), go: walks(p(8, 1), { map: passage }) }

  it("units that arrived make way for one that has not, and come back", () => {
    // The second one is not next to the passer. The first one asks it.
    for (const hosts of [[p(4, 2)], [p(4, 2), p(5, 2)], [p(3, 2), p(4, 2)]]) for (const first of [true, false]) {
      const units = first ? [passer, ...hosts.map(host)] : [...hosts.map(host), passer], at = first ? 0 : hosts.length
      const frames = play(units, 600)
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(inWall(frames, passage)).toBeLessThan(Hair)
      expect(frames.at(-1)!.map(spot)).toEqual(units.map((it, i) => i === at ? p(8, 1) : it.at))
      // It is at its goal all the time, but for the ticks in which it has to search again.
      for (const frame of frames) frame.forEach((it, i) => i === at || expect(it.arrived).toBe(!it.lost))
      hosts.forEach((goal, i) => expect(Math.max(...frames.map(frame => far(frame[first ? i + 1 : i]!, goal)))).toBeGreaterThan(1))
    }
  })

  it("a unit that no longer asks holds its place, and closes the passage", () => {
    const { at, go } = host(p(4, 2)), frames = play([passer, { at, go: until(30, go, stands) }], 400)
    expect(frames.every(([, it]) => it!.x === 4 && it!.y === 2)).toBe(true)
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(frames.every(([it]) => it!.x < 3.2 && !it!.arrived)).toBe(true)
  })

  it("the one goes first that joined first, and the other one lets it pass", () => {
    const left = { at: p(1, 2), go: walks(p(7, 2), { map: passage }) }, right = { at: p(7, 2), go: walks(p(1, 2), { map: passage }) }
    for (const units of [[left, right], [right, left]]) {
      const frames = play(units, 700), [first, second] = [0, 1].map(i => since(frames, frame => frame[i]!.arrived))
      expect(overlap(frames)).toBeLessThan(Hair)
      expect(inWall(frames, passage)).toBeLessThan(Hair)
      expect(first).toBeLessThan(second!)
      expect(second).toBeLessThan(700)
    }
  })
})

describe("a path", () => {
  const follows = (path: readonly Point[], map?: Nav.Grid, speed = 2): Go => ({ unit }) => unit.follow(path, { speed, ...(map && { map }) })
  /** The first answer for a unit that stands there. */
  const first = (at: Point, path: readonly Point[], map?: Nav.Grid) =>
    play([{ at, go: follows(path, map) }], 1)[0]![0]!
  const around = plan(".........", "########.", "########.", "########.", ".........")
  const turn = [p(0, 0), p(8, 0), p(8, 4), p(0, 4)]

  it("is gone on with from the nearest part, and not from its start", () => {
    expect(first(p(3, 0), turn, around).velocity).toEqual(p(2, 0))
    expect(first(p(8, 2), turn, around).velocity).toEqual(p(0, 2))
    // It sees the first part here as well, through a gap.
    expect(first(p(3, 4), turn, plan(".........", "###.####.", "###.####.", "###.####.", ".........")).velocity).toEqual(p(-2, 0))
    const frames = play([{ at: p(8, 1), go: follows(turn, around) }], 400)
    expect(inWall(frames, around)).toBeLessThan(Hair)
    expect(since(frames, ([it]) => it!.arrived)).toBeLessThan(11 / 2 * 60 + 5)
  })

  it("is gone on with from a part that the unit sees, also when a nearer one is behind a wall", () => {
    const map = plan("........", "######..", "........", "........", "........"), path = [p(0, 0), p(7, 0), p(7, 4)]
    const frames = play([{ at: p(3, 2), go: follows(path, map) }], 300)
    expect(frames[0]![0]!.velocity!.x).toBeGreaterThan(0)
    expect(inWall(frames, map)).toBeLessThan(Hair)
    expect(spot(frames.at(-1)![0]!)).toEqual(p(7, 4))
  })

  it("is not gone back to where it is nearest, but ahead, as far as the unit sees", () => {
    const { x, y } = first(p(1, 2), [p(0, 0), p(8, 0)], plan(".........", "....#....", ".........")).velocity!
    expect(x).toBeGreaterThan(0.5)
    expect(y).toBeLessThan(-0.5)
  })

  it("leads around what costs more than the way around", () => {
    const map = plan(".......", "999999.", "999999.", "999999."), found = Nav.findPath(map, p(0, 0), p(6, 3), { radius: 0.4 })
    const frames = play([{ at: p(0, 0), go: follows(found._tag === "Found" ? found.path : [], map) }], 400)
    expect(spot(frames.at(-1)![0]!)).toEqual(p(6, 3))
    expect(frames.every(([it]) => map.rows[Math.round(it!.y)]![Math.round(it!.x)] === 1)).toBe(true)
  })

  it("is lost for a unit that sees no part of it, until it searches again", () => {
    const elsewhere = [p(0, 0), p(6, 0)]
    expect(first(p(0, 4), elsewhere, around)).toMatchObject({ velocity: Vec2.zero, lost: true, arrived: false })
    // Without a map there is no wall.
    expect(first(p(0, 4), elsewhere).lost).toBe(false)
    const frames = play([{ at: p(0, 4), go: until(20, follows(elsewhere, around), walks(p(0, 0), { map: around })) }], 800)
    expect(frames[18]![0]).toMatchObject({ x: 0, y: 4, lost: true })
    expect(frames.slice(19).some(([it]) => it!.lost)).toBe(false)
    expect(spot(frames.at(-1)![0]!)).toEqual(Vec2.zero)
  })

  it("is gone straight over open ground, also when it has a point in each cell", () => {
    const map = Nav.grid(Array.from({ length: 12 }, () => Array.from({ length: 40 }, () => 1)))
    const path = Array.from({ length: 50 }, (_, i) => p(Math.min(i, 39), Math.max(0, i - 39)))
    // The path is 49 long, and the straight way is 40.3.
    expect(since(play([{ at: p(0, 0), go: follows(path, map, 10) }], 300), ([it]) => it!.arrived)).toBeLessThan(47 / 10 * 60)
  })

  it("may be a single point, and ends right there", () => {
    const frames = play([{ at: p(0, 0), go: follows([p(1, 0.5)]) }], 60), from = since(frames, ([it]) => it!.arrived)
    expect(far(frames[from - 1]![0]!, p(1, 0.5))).toBeLessThan(Hair)
    expect(spot(frames.at(-1)![0]!)).toEqual(p(1, 0.5))
    expect(frames.every(([it]) => it!.x <= 1 + Hair)).toBe(true)
  })

  it("is followed from corner to corner on a mesh, which it does not leave", () => {
    const box = (x: number, y: number, width: number, height: number) => [p(x, y), p(x + width, y), p(x + width, y + height), p(x, y + height)]
    const mesh = Nav.mesh([box(0, 0, 6, 1), box(6, 0, 1, 1), box(6, 1, 1, 6)]), found = Nav.findPath(mesh, p(0.5, 0.5), p(6.5, 6.5))
    const path = found._tag === "Found" ? found.path : []
    expect(path).toHaveLength(3)
    const frames = play([{ at: p(0.5, 0.5), go: ({ unit }) => unit.follow(path, { speed: 2 }) }], 100)
    expect(frames.every(([it]) => Nav.walkable(mesh, it!))).toBe(true)
  })
})

describe("a goal", () => {
  it("is taken by the first one, and the others have arrived around it", () => {
    const units = Array.from({ length: 9 }, (_, i) => ({ at: p(i % 3 * 1.5 - 8, Math.floor(i / 3) * 1.5 - 1.5), go: walks(Vec2.zero) }))
    const frames = play(units, 700), last = frames.at(-1)!
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(last.every(it => it.arrived)).toBe(true)
    expect(last.filter(it => far(it, Vec2.zero) < 0.001)).toHaveLength(1)
    // In a line, half of them would be farther away than this.
    expect(Math.max(...last.map(it => far(it, Vec2.zero)))).toBeLessThan(4 * 0.8)
  })

  it("is taken by one that stands there and never asks", () => {
    const frames = play([{ at: p(-3, 0), go: walks(Vec2.zero) }, { at: p(0.1, 0) }], 200)
    expect(frames.at(-1)![0]!.arrived).toBe(true)
    expect(far(...frames.at(-1)! as unknown as [Seen, Seen])).toBeLessThan(1)
  })

  it("is free for the next one when the first one leaves, which has arrived all the time", () => {
    const frames = play([{ at: p(-2, 0), go: until(200, walks(Vec2.zero), charges(p(0, 3))) }, { at: p(-4, 0), go: walks(Vec2.zero) }], 400)
    const from = frames.findIndex(([, it]) => it!.arrived)
    expect(from).toBeLessThan(199)
    expect(far(frames[199]![1]!, Vec2.zero)).toBeGreaterThan(0.5)
    expect(frames.slice(from).every(([, it]) => it!.arrived)).toBe(true)
    expect(spot(frames.at(-1)![1]!)).toEqual(Vec2.zero)
  })

  it("has to be reached again by a unit that was put somewhere else", () => {
    const go = walks(Vec2.zero), frames = play([{ at: p(0, 0), go: self => self.tick === 5 ? Effect.succeed(p(120, 0)) : go(self) }], 80)
    expect(frames[3]![0]!.arrived).toBe(true)
    expect(since(frames, ([it]) => it!.arrived)).toBeGreaterThan(60)
    expect(frames.at(-1)![0]).toMatchObject({ x: 0, arrived: true })
  })

  it("is not taken by those that are only in the way", () => {
    const frames = play([{ at: p(-3, 0), go: walks(p(3, 0)) }, { at: p(0, 0) }, { at: p(2, 0), go: walks(p(-3, 1)) }], 400)
    expect(frames.every(([it]) => !it!.arrived || far(it!, p(3, 0)) < 0.001)).toBe(true)
    expect(frames.at(-1)![0]!.arrived).toBe(true)
  })
})

describe("the same bytes", () => {
  it("come from every checkpoint and after every rollback, while units make way", () => {
    // One waits in the passage, one comes from each side, and nobody is where it was at the end.
    const { game } = crowd([
      { at: p(4, 2), go: walks(p(4, 2), { map: passage, speed: 5 }) }, { at: p(3, 2), go: walks(p(7, 1), { map: passage, speed: 5 }) },
      { at: p(7, 2.5), go: walks(p(6.6, 4), { map: passage, speed: 5 }), pace: tick => tick % 9 < 2 ? 0 : 1.5 }
    ])
    everywhere(game, quiet(90))
  })

  it("come after ticks in which nothing changed but who asks", () => {
    const { game } = crowd([
      { at: p(0, 0), go: until(30, self => Effect.as(self.unit.steer(Vec2.zero), undefined), steers(p(3, 0))) },
      { at: p(0.9, 0.1), go: until(10, self => Effect.as(self.unit.steer(Vec2.zero, { speed: 2 }), undefined), stands) }
    ])
    everywhere(game, quiet(35))
  })

  it("come when a tick runs again in which a unit moves by itself, and not as told", () => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 0 }), unit = yield* Avoidance.unit({ radius: 0.1 })
        yield* Node.process(Effect.gen(function*() {
          const { Go } = yield* Player.of(Player.Id.make("0")).read(Pad), delta = yield* Node.delta
          const { x } = Go ? yield* unit.steer(p(20, 0)) : p(20, 0)
          yield* place.update(now => ({ ...now, x: now.x + x * delta }))
        }))
      })
    }) {}
    corrected(Node.simulation(Root, { input: [Pad], players: 1 }), 2)
  })

  it("come when a unit is made again, after a tick in which it had ended", () => {
    // In a formation many are at one distance, so rounding decides which one is the last that counts.
    const seat = (i: number) => p(3.4 + i % 6 * 0.9, 0.8 + Math.floor(i / 6) * 0.9)
    class Seat extends Node.Service<Seat>()("Seat", {
      make: Effect.fnUntraced(function*({ i }: { readonly i: number }) {
        const place = yield* Node2D.place(seat(i)), unit = yield* Avoidance.unit({ radius: 0.35 })
        yield* Node.process(Effect.gen(function*() {
          if (i === 1) return yield* place.set({ ...seat(i), x: seat(i).x + ((yield* Node.tick) - 2) / 6, angle: 0 })
          const { x, y } = yield* unit.steer(Vec2.zero, { speed: 1 }), delta = yield* Node.delta
          if (i === 4) yield* place.update(now => ({ ...now, x: now.x + x * delta, y: now.y + y * delta }))
        }))
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const seats = yield* Node.group("Seats", Seat)
        for (let i = 0; i < 36; i++) yield* seats.spawn({ i })
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => seats.free(({ i }) => i === 1))
      })
    }) {}
    corrected(Node.simulation(Root, { input: [Pad], players: 1 }), 1)
  })

  it("stay as they are when the game changes a point that a unit has reached", () => {
    const end = { x: 0, y: 0 }, { game } = crowd([{ at: p(0, 0), go: ({ unit }) => unit.follow([end], { speed: 2 }) }])
    const on = program(game, { services: Context.empty() }), state = on.tick(on.start([], 1), does()), before = save(on, state)
    end.x = 5
    expect(save(on, state)).toBe(before)
  })

  it("come when units join and end in the middle of the others", () => {
    class Guest extends Node.Service<Guest>()("Guest", {
      make: Effect.fnUntraced(function*({ at, to }: { readonly at: Point; readonly to: Point }) {
        const place = yield* Node2D.place(at), unit = yield* Avoidance.unit({ radius: 0.4 })
        yield* Node.process(Effect.gen(function*() {
          const step = yield* unit.follow([to], { speed: 4 }), delta = yield* Node.delta
          yield* place.update(now => ({ ...now, x: now.x + step.velocity.x * delta, y: now.y + step.velocity.y * delta }))
          if (step.arrived) yield* Node.free
        }))
        return { at: Effect.map(place.get, ({ x, y }) => p(x, y)) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const guests = yield* Node.group("Guests", Guest)
        yield* Node.process(Effect.flatMap(Node.tick, tick => {
          const at = [p(-3, 0), p(3, 0), p(0, -3), p(0, 3)][Math.floor(tick / 10) % 4]!
          return tick % 10 === 0 ? guests.spawn({ at, to: p(at.y / 2 - at.x, -at.x / 2 - at.y) }) : Effect.void
        }))
        return { all: Effect.flatMap(guests.all, all => Effect.all(all.map(it => it.at))) }
      })
    }) {}
    const game = Node.simulation(Root), frames = through(game, Root, 300, root => root.all)
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(frames.at(-1)!.length).toBeLessThan(20)
    everywhere(game, quiet(80))
  })
})

describe("a body", () => {
  class Post extends Node.Service<Post>()("Post", {
    make: Effect.fnUntraced(function*({ at }: { readonly at: Point }) { yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 1) }), at) })
  }) {}
  /** `slide` is a character, `push` is a ball that is told how fast to go, and `thrown` is one that never asks. */
  type Kind = "slide" | "push" | "thrown"
  class Mover extends Node.Service<Mover>()("Mover", {
    make: Effect.fnUntraced(function*({ at, to, kind }: { readonly at: Point; readonly to: Point; readonly kind: Kind }) {
      const shape = Shape.circle(0.4), body = yield* Body2D.make(kind === "slide" ? Body.kinematic({ shape }) : Body.dynamic({ shape }), at)
      const unit = yield* Avoidance.unit({ radius: 0.42 })
      if (kind === "thrown") yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 1 ? body.velocity.set({ ...to, angular: 0 }) : Effect.void))
      else yield* Node.process(Effect.gen(function*() {
        const { velocity } = yield* unit.follow([to], { speed: 2 })
        if (kind === "slide") yield* body.slide(velocity)
        else yield* body.velocity.set({ ...velocity, angular: 0 })
      }))
      return { at: Effect.map(body.pose.get, ({ x, y }) => p(x, y)) }
    })
  }) {}
  const bodies = (units: readonly { readonly at: Point; readonly to: Point; readonly kind: Kind }[], ticks: number) => Effect.gen(function*() {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: Vec2.zero })
        // No unit, so only the solver knows of it. It stands half in the way of the first one.
        yield* Post.add("Post", { at: p(3.4, 0.85) })
        const all: Effect.Success<ReturnType<typeof Mover.add>>[] = []
        for (const [i, unit] of units.entries()) all.push(yield* Mover.add(`unit${i}`, unit))
        return { all: Effect.all(all.map(it => it.at)) }
      })
    }) {}
    return through(Node.simulation(Root), Root, ticks, root => root.all, { services: yield* Effect.context<never>() })
  }).pipe(Effect.provide(Rapier2D.layer))

  it.effect.each(["slide", "push"] as const)("goes by the answer with %s, and stays out of what only the solver knows", kind => Effect.gen(function*() {
    const units = ring(8, 5).map(({ at }) => ({ at, to: Vec2.scale(at, -1), kind })), frames = yield* bodies(units, 700)
    expect(overlap(frames)).toBeLessThan(Hair)
    frames.at(-1)!.forEach((at, i) => expect(far(at, units[i]!.to)).toBeLessThan(0.05))
  }))

  it.effect("is seen to go as fast as the solver moves it", () => Effect.gen(function*() {
    const frames = yield* bodies([{ at: p(6, -2), to: p(-5, 0), kind: "thrown" }, { at: p(-6, -2), to: p(2, -2), kind: "slide" }], 300)
    expect(overlap(frames)).toBeLessThan(Hair)
    expect(frames.at(-1)![0]!.y).toBeCloseTo(-2, 5)
    expect(far(frames.at(-1)![1]!, p(2, -2))).toBeLessThan(0.05)
  }))

  it.effect("of a child is an obstacle for its parent, because it has a place of its own", () => Effect.gen(function*() {
    class Captain extends Node.Service<Captain>()("Captain", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place(Vec2.zero), unit = yield* Avoidance.unit({ radius: 0.42 })
        const soldier = yield* Mover.add("Soldier", { at: p(3, 0), to: p(3, 0), kind: "slide" })
        yield* Node.process(Effect.gen(function*() {
          const { velocity } = yield* unit.follow([p(6, 0)], { speed: 2 }), delta = yield* Node.delta
          yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
        }))
        return { both: Effect.all([place.get, soldier.at]) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: Vec2.zero })
        return { both: (yield* Captain.add("Captain")).both }
      })
    }) {}
    const frames = through(Node.simulation(Root), Root, 260, root => root.both, { services: yield* Effect.context<never>() })
    expect(overlap(frames, () => 0.42)).toBeLessThan(Hair)
    expect(spot(frames.at(-1)![0]!)).toEqual(p(6, 0))
  }).pipe(Effect.provide(Rapier2D.layer)))
})

describe("a unit is refused", () => {
  const fails = (make: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
    class Lost extends Node.Service<Lost>()("Lost", { make: Effect.asVoid(make) as Effect.Effect<void> }) {}
    class Root extends Node.Service<Root>()("Root", { make: Effect.asVoid(Lost.add("Lost")) }) {}
    const exit = yield* Effect.exit(Effect.flatMap(Session.run(Node.simulation(Root)), session => session.tick()))
    return Exit.isFailure(exit) ? String(exit.cause) : "nothing failed"
  }).pipe(Effect.scoped)
  const asks = (ask: (unit: Avoidance.Unit) => Effect.Effect<unknown>) => fails(Effect.gen(function*() {
    yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(ask(yield* Avoidance.unit({ radius: 1 })))
  }))

  it.effect("with a radius, a speed or groups that are none, or an empty path", () => Effect.gen(function*() {
    for (const radius of [0, -1, NaN, Infinity]) {
      expect(yield* fails(Effect.andThen(Node2D.place({ x: 0, y: 0 }), Avoidance.unit({ radius })))).toMatch(/RangeError: Expected a positive finite radius/)
    }
    for (const groups of [-1, 0.5, 2 ** 32]) {
      expect(yield* fails(Effect.andThen(Node2D.place({ x: 0, y: 0 }), Avoidance.unit({ radius: 1, groups })))).toMatch(/RangeError: Expected groups from Groups.make/)
    }
    for (const speed of [-1, NaN, Infinity]) {
      expect(yield* asks(unit => unit.steer(p(1, 0), { speed }))).toMatch(/RangeError: Expected a nonnegative finite speed/)
      expect(yield* asks(unit => unit.follow([p(1, 0)], { speed }))).toMatch(/RangeError: Expected a nonnegative finite speed/)
    }
    expect(yield* asks(unit => unit.follow([], { speed: 1 }))).toMatch(/RangeError: Expected a path of at least one point/)
    expect(yield* asks(unit => unit.steer({ x: NaN, y: 0 }))).toMatch(/RangeError/)
  }))

  it.effect("without a place, at no place, and declared twice", () => Effect.gen(function*() {
    expect(yield* fails(Avoidance.unit({ radius: 1 }))).toMatch(/TypeError: Root\/Lost is a unit without a place/)
    expect(yield* asks(unit => unit.steer(p(1, 0)))).toBe("nothing failed")
    expect(yield* fails(Effect.gen(function*() {
      yield* Node2D.place({ x: NaN, y: 0 })
      yield* Node.process((yield* Avoidance.unit({ radius: 1 })).steer(p(1, 0)))
    }))).toMatch(/RangeError: Root\/Lost is at NaN, NaN, which is no place/)
    expect(yield* fails(Effect.gen(function*() {
      yield* Node2D.place({ x: 0, y: 0 })
      yield* Avoidance.unit({ radius: 1 })
      yield* Avoidance.unit({ radius: 1 })
    }))).toMatch(/TypeError: Root\/Lost is a unit already/)
  }))

  it.effect("on a page, when it asks in `make`, and with a mesh for a map", () => Effect.gen(function*() {
    expect(yield* fails(Effect.gen(function*() {
      yield* Node2D.place({ x: 0, y: 0 })
      yield* (yield* Avoidance.unit({ radius: 1 })).steer(p(1, 0))
    }))).toMatch(/TypeError: While a node is made, it cannot look at the rest of the game/)
    const mesh = Nav.mesh([[p(0, 0), p(1, 0), p(1, 1), p(0, 1)]])
    expect(yield* asks(unit => unit.steer(p(1, 0), { map: mesh as unknown as Nav.Grid }))).toMatch(/TypeError: Units stay out of the walls of a Nav.grid/)
    class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(Avoidance.unit({ radius: 1 })) }) {}
    const page = yield* Effect.exit(Effect.scoped(Story.run(Browser.node(Page, h => h.div()))))
    expect(Exit.isFailure(page) && String(page.cause)).toMatch(/Avoidance.unit is for a game/)
  }))
})
