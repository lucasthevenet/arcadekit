/**
 * What `check.ts` cannot show: 3D, bodies, time that goes slowly, teams, jumps, who carries whom, and every rollback.
 *
 *     node --experimental-strip-types design/avoidance/games.ts
 */
import assert from "node:assert/strict"
import { Context, Effect, type Layer } from "effect"
import { Node, Node2D, Node3D, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Nav } from "arcadekit/navigation"
import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { load, save } from "../../packages/arcadekit/dist/internal/kernel/checkpoint.js"
import { program } from "../../packages/arcadekit/dist/internal/kernel/program.js"

type Point = Vec2.Vec2
interface Props {
  readonly at: Point
  readonly goal: Point
  readonly speed?: number
  readonly radius?: number
  readonly groups?: number
  readonly pace?: number
  readonly rows?: readonly (readonly number[])[]
  readonly height?: number
  /** Whether it walks by itself, and not when its parent says so. */
  readonly alone?: boolean
}
const p = Vec2.make
const flat = ({ x, y }: Point) => p(x, y)

/** The walker of the document, in 2D. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ at, goal, speed = 2, pace = 1, rows, alone, ...unit }: Props) {
    const place = yield* Node2D.place(at), body = yield* Avoidance.unit({ radius: 0.4, ...unit })
    const map = rows && Nav.grid(rows), start = map ? Nav.findPath(map, at, goal, { radius: unit.radius ?? 0.4 }) : undefined
    const path = start?._tag === "Found" ? start.path : [at, goal]
    yield* Node.timeScale(pace)
    const go = Effect.gen(function*() {
      const step = yield* body.follow(path, { speed, ...(map && { map }) }), delta = yield* Node.delta
      yield* place.update(now => ({ ...now, x: now.x + step.velocity.x * delta, y: now.y + step.velocity.y * delta }))
    })
    if (alone) yield* Node.process(go)
    return { at: Effect.map(place.get, flat), go: alone ? Effect.void : go }
  })
}) {}
/** Moves its units itself, so that they can go in another order than the one they joined in. */
const crowd = (order: "forwards" | "backwards", pace = 1) => {
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.fnUntraced(function*({ units }: { readonly units: readonly Props[] }) {
      const all: Effect.Success<ReturnType<typeof Walker.add>>[] = []
      for (const [i, unit] of units.entries()) all.push(yield* Walker.add(`unit${i}`, unit))
      yield* Node.timeScale(pace)
      yield* Node.process(Effect.forEach(order === "forwards" ? all : [...all].reverse(), ({ go }) => go, { discard: true }))
      return { at: Effect.all(all.map(({ at }) => at)) }
    })
  }) {}
  return Node.simulation(Root)
}
const watch = <A>(game: any, props: unknown, ticks: number, layer: Layer.Layer<any, any> = Rapier2D.layer): Promise<A[]> =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const session = yield* Session.run(game, { props } as never) as Effect.Effect<any>, all: A[] = []
    for (let i = 0; i < ticks; i++) {
      yield* session.tick()
      all.push(session.read((root: any) => root.at))
    }
    return all
  })).pipe(Effect.provide(layer)) as Effect.Effect<A[]>)

const overlap = (frames: readonly (readonly Point[])[], radius: readonly number[]) => Math.max(0, ...frames.map(frame => Math.max(...frame.flatMap((a, i) =>
  frame.slice(0, i).map((b, j) => radius[i]! + radius[j]! - Vec2.distance(a, b))))))
const ring = (n: number, r: number, more: Partial<Props> = {}): Props[] => Array.from({ length: n }, (_, i) => {
  const a = i / n * 2 * Math.PI, at = p(r * Math.cos(a), r * Math.sin(a))
  return { at, goal: p(-at.x, -at.y), ...more }
})
const there = (frame: readonly Point[], units: readonly Props[]) => frame.filter((at, i) => Vec2.distance(at, units[i]!.goal) < 0.01).length
const say = (name: string, what: unknown) => console.log(name.padEnd(34), what)

// Who runs first in a tick changes nothing.
{
  const units = ring(20, 8), one = await watch<Point[]>(crowd("forwards"), { units }, 900), other = await watch<Point[]>(crowd("backwards"), { units }, 900)
  assert.deepEqual(one, other)
  say("20 units, backwards", `same bits in 900 ticks, ${there(one.at(-1)!, units)}/20 there`)
}

// However a machine got to a tick, it goes on with the same bytes.
{
  const rows = Array.from({ length: 9 }, (_, y) => Array.from({ length: 15 }, (_, x) => x === 7 && y !== 4 ? 0 : 1))
  const units = Array.from({ length: 10 }, (_, i): Props => i % 2 ? { at: p(5, 2 + (i >> 1)), goal: p(12, 1 + (i >> 1)), rows } : { at: p(9, 2 + (i >> 1)), goal: p(2, 1 + (i >> 1)), rows })
  const game = crowd("forwards"), props = { units }, input = { players: [], frames: {} } as never, ticks = 400
  const open = () => program(game as never, { services: Context.empty(), props } as never) as any
  const run = (on: any, state: any, n: number) => { for (let i = 0; i < n; i++) state = on.tick(state, input); return state }
  const running = open(), first = running.start([], 1), end = save(running, run(running, first, ticks))
  let state = running.start([], 1), checked = 0
  for (let at = 0; at < ticks; at++) {
    if (at % 8 === 0) {
      const other = open()
      assert.equal(save(other, run(other, load(other, save(running, state)), ticks - at)), end, `loaded at ${at}`)
      run(running, state, Math.min(30, ticks - at))
      checked++
    }
    state = running.tick(state, input)
  }
  assert.equal(save(running, state), end)
  say("doorway, saved and rolled back", `same bytes from ${checked} of ${ticks} ticks`)
}

// Units that come and go in the middle of a crowd, with every rollback.
{
  class Guest extends Node.Service<Guest>()("Guest", {
    make: Effect.fnUntraced(function*({ at, goal }: { readonly at: Point; readonly goal: Point }) {
      const place = yield* Node2D.place(at), unit = yield* Avoidance.unit({ radius: 0.4 })
      yield* Node.process(Effect.gen(function*() {
        const step = yield* unit.follow([goal], { speed: 2 }), delta = yield* Node.delta
        yield* place.update(now => ({ ...now, x: now.x + step.velocity.x * delta, y: now.y + step.velocity.y * delta }))
        if (step.arrived) yield* Node.free
      }))
      return { at: Effect.map(place.get, flat) }
    })
  }) {}
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.gen(function*() {
      const guests = yield* Node.group("guests", Guest), count = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const n = yield* count.get
        yield* count.set(n + 1)
        if (n % 15 !== 0 || n > 450) return
        const side = n / 15 % 4, x = side < 2 ? side * 12 - 6 : 0, y = side < 2 ? 0 : (side - 2) * 12 - 6
        yield* guests.spawn({ at: p(x, y), goal: p(-x, -y) })
      }))
      return { at: Effect.flatMap(Node.all(Guest), all => Effect.all(all.map(({ at }) => at))) }
    })
  }) {}
  const game = Node.simulation(Root), input = { players: [], frames: {} } as never, ticks = 900
  const frames = await watch<Point[]>(game, undefined, ticks)
  const open = () => program(game as never, { services: Context.empty() } as never) as any
  const run = (on: any, state: any, n: number) => { for (let i = 0; i < n; i++) state = on.tick(state, input); return state }
  const running = open(), end = save(running, run(running, running.start([], 1), ticks))
  let state = running.start([], 1), checked = 0
  for (let at = 0; at < ticks; at++) {
    if (at % 25 === 0) {
      const other = open()
      assert.equal(save(other, run(other, load(other, save(running, state)), ticks - at)), end, `loaded at ${at}`)
      run(running, state, Math.min(60, ticks - at))
      checked++
    }
    state = running.tick(state, input)
  }
  assert.equal(save(running, state), end)
  // A guest can come where another one stands. Only that may overlap, and it must never grow.
  let grown = 0
  frames.forEach((frame, t) => frame.forEach((a, i) => frame.slice(0, i).forEach((b, j) => {
    const were = frames[t - 1], was = (q: Point) => were?.find(o => Vec2.distance(o, q) < 0.035)
    const c = was(a), d = was(b), now = 0.8 - Vec2.distance(a, b)
    if (c && d) grown = Math.max(grown, now - Math.max(0, 0.8 - Vec2.distance(c, d)))
  })))
  assert.ok(grown < 1e-6, `overlap grew by ${grown}`)
  say("31 that come and go", `same bytes from ${checked} of ${ticks} ticks, overlap where one came ${overlap(frames.filter(f => f.length > 1), Array(31).fill(0.4)).toFixed(6)}, at most ${Math.max(...frames.map(f => f.length))} at once, ${frames.at(-1)!.length} left`)
}

// In slow motion the units go the same ways.
{
  const units = ring(12, 7), normal = await watch<Point[]>(crowd("forwards"), { units }, 900)
  for (const [pace, times] of [[0.25, 4], [0.5, 2], [2, 0.5]] as const) {
    const slow = await watch<Point[]>(crowd("forwards", pace), { units }, 900 * times)
    say(`ring of 12 at ${pace} of the speed`, `overlap ${overlap(slow, units.map(() => 0.4)).toFixed(6)}, ${there(slow.at(-1)!, units)}/12 there, last ${
      (slow.findIndex(f => there(f, units) === 12) / 60 * pace).toFixed(1)} s of its own (${(normal.findIndex(f => there(f, units) === 12) / 60).toFixed(1)} at full speed)`)
  }
  const mixed = units.map((unit, i) => ({ ...unit, alone: true, pace: i % 3 === 0 ? 0.25 : i === 1 ? 0 : 1 })), frames = await watch<Point[]>(crowd("forwards"), { units: mixed }, 3600)
  say("ring, 4 slow and 1 stopped", `overlap ${overlap(frames, units.map(() => 0.4)).toFixed(6)}, ${there(frames.at(-1)!, units)}/11 there`)
}

// Teams.
{
  const lines = (a: Partial<Props>, b: Partial<Props>): Props[] => Array.from({ length: 10 }, (_, i) => i % 2
    ? { at: p(-6, i / 2 - 2), goal: p(6, i / 2 - 2), ...a } : { at: p(6, i / 2 - 2.5), goal: p(-6, i / 2 - 2.5), ...b })
  const off = async (units: Props[], who: (i: number) => boolean) => {
    const frames = await watch<Point[]>(crowd("forwards"), { units }, 1200)
    return { aside: Math.max(...frames.flatMap(f => f.flatMap((at, i) => who(i) ? [Math.abs(at.y - units[i]!.at.y)] : []))).toFixed(3),
      overlap: overlap(frames, units.map(u => u.radius ?? 0.4)).toFixed(3), there: there(frames.at(-1)!, units), of: units.length,
      last: (frames.findIndex(f => who(0) ? Vec2.distance(f[0]!, units[0]!.goal) < 0.01 : there(f, units) === units.length) / 60).toFixed(1) }
  }
  say("two teams, one group each", await off(lines({ groups: Groups.make(1, 1) }, { groups: Groups.make(2, 2) }), () => true))
  say("two teams, all mind all", await off(lines({}, {}), () => true))
}

// On the ground of a game in 3D, and one unit on a bridge above it.
{
  class Person extends Node.Service<Person>()("Person", {
    make: Effect.fnUntraced(function*({ at, goal, speed = 2, height = 0 }: Props) {
      const place = yield* Node3D.place({ x: at.x, y: height, z: at.y }), unit = yield* Avoidance.unit({ radius: 0.4 })
      yield* Node.process(Effect.gen(function*() {
        const step = yield* unit.follow([at, goal], { speed }), delta = yield* Node.delta
        yield* place.update(now => ({ ...now, x: now.x + step.velocity.x * delta, z: now.z + step.velocity.y * delta }))
      }))
      return { at: Effect.map(place.get, ({ x, z }) => p(x, z)) }
    })
  }) {}
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.fnUntraced(function*({ units }: { readonly units: readonly Props[] }) {
      const all: { readonly at: Effect.Effect<Point> }[] = []
      for (const [i, unit] of units.entries()) all.push(yield* Person.add(`unit${i}`, unit))
      return { at: Effect.all(all.map(({ at }) => at)) }
    })
  }) {}
  const units = ring(8, 6), over: Props = { at: p(-8, 0), goal: p(8, 0), height: 3 }
  const deep = await watch<Point[]>(Node.simulation(Root), { units: [...units, over] }, 900), plain = await watch<Point[]>(crowd("forwards"), { units }, 900)
  assert.deepEqual(deep.map(frame => frame.slice(0, 8)), plain)
  assert.equal(Math.max(...deep.map(frame => Math.abs(frame[8]!.y))), 0)
  say("ring of 8 in 3D", "same bits as in 2D, and a unit 3 above goes straight")
}

// Bodies: the solver moves them, and walls that only the solver knows stop them.
{
  class Post extends Node.Service<Post>()("Post", {
    make: Effect.fnUntraced(function*({ at }: { readonly at: Point }) { yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 1) }), at) })
  }) {}
  class Mover extends Node.Service<Mover>()("Mover", {
    make: Effect.fnUntraced(function*({ at, goal, kind, speed = 2 }: Props & { readonly kind: "slide" | "push" }) {
      const shape = Shape.circle(0.4)
      const body = yield* Body2D.make(kind === "slide" ? Body.kinematic({ shape }) : Body.dynamic({ shape }), at)
      const unit = yield* Avoidance.unit({ radius: 0.42 })
      yield* Node.process(Effect.gen(function*() {
        const step = yield* unit.follow([at, goal], { speed })
        if (kind === "slide") yield* body.slide(step.velocity)
        else yield* body.velocity.set({ ...step.velocity, angular: 0 })
      }))
      return { at: Effect.map(body.pose.get, flat) }
    })
  }) {}
  const root = (kind: "slide" | "push") => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.fnUntraced(function*({ units }: { readonly units: readonly Props[] }) {
        yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
        for (const [i, at] of [p(0, 9), p(9, 0.3)].entries()) yield* Post.add(`post${i}`, { at })
        const all: { readonly at: Effect.Effect<Point> }[] = []
        for (const [i, unit] of units.entries()) all.push(yield* Mover.add(`unit${i}`, { ...unit, kind }))
        return { at: Effect.all(all.map(({ at }) => at)) }
      })
    }) {}
    return Node.simulation(Root)
  }
  for (const kind of ["slide", "push"] as const) {
    const units = ring(12, 7), frames = await watch<Point[]>(root(kind), { units }, 1500)
    say(`ring of 12 bodies, ${kind}`, `overlap ${overlap(frames, units.map(() => 0.4)).toFixed(6)}, ${
      frames.at(-1)!.filter((at, i) => Vec2.distance(at, units[i]!.goal) < 0.05).length}/12 there, ${(frames.findIndex(f => f.every((at, i) => Vec2.distance(at, units[i]!.goal) < 0.05)) / 60).toFixed(1)} s`)
  }
}

// Something carries a unit, which never moves by itself. The others see it coming.
{
  class Seat extends Node.Service<Seat>()("Seat", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: 0, y: 1 })
      yield* Avoidance.unit({ radius: 0.4 })
      return { at: place.get }
    })
  }) {}
  class Cart extends Node.Service<Cart>()("Cart", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: 6, y: -1 }), seat = yield* Seat.add("seat")
      yield* Node.process(Effect.flatMap(Node.delta, delta => place.update(now => ({ ...now, x: now.x - 3 * delta }))))
      return { at: Effect.zipWith(place.get, seat.at, (a, b) => p(a.x + b.x, a.y + b.y)) }
    })
  }) {}
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.gen(function*() {
      const cart = yield* Cart.add("cart"), walker = yield* Walker.add("walker", { at: p(-6, 0), goal: p(6, 0) })
      yield* Node.process(walker.go)
      return { at: Effect.all([cart.at, walker.at]) }
    })
  }) {}
  const frames = await watch<Point[]>(Node.simulation(Root), undefined, 420)
  assert.ok(Vec2.distance(frames.at(-1)![1]!, p(6, 0)) < 0.01)
  say("carried at 3, met head on", `overlap ${overlap(frames, [0.4, 0.4]).toFixed(6)}, aside ${Math.max(...frames.map(f => Math.abs(f[1]!.y))).toFixed(2)}`)
}

// Somebody who jumps to another place disturbs nobody, and is seen where it is from then on.
{
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.gen(function*() {
      const walker = yield* Walker.add("walker", { at: p(-6, 0), goal: p(6, 0) }), ghost = yield* Jumper.add("jumper")
      yield* Node.process(walker.go)
      return { at: Effect.all([walker.at, ghost.at]) }
    })
  }) {}
  class Jumper extends Node.Service<Jumper>()("Jumper", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: 4, y: 8 })
      yield* Avoidance.unit({ radius: 0.4 })
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 60 ? place.set({ x: 4, y: 4, angle: 0 }) : Effect.void))
      return { at: Effect.map(place.get, flat) }
    })
  }) {}
  const frames = await watch<Point[]>(Node.simulation(Root), undefined, 420)
  say("somebody jumps", `the walker leaves its line by ${Math.max(...frames.map(f => Math.abs(f[0]!.y))).toFixed(6)}`)
}

// A unit that carries another one does not mind it, and the others mind both.
{
  class Gunner extends Node.Service<Gunner>()("Gunner", {
    make: Effect.gen(function*() { yield* Node2D.place({ x: 0.5, y: 0 }); yield* Avoidance.unit({ radius: 0.3 }) })
  }) {}
  class Tank extends Node.Service<Tank>()("Tank", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: -5, y: 0 }), unit = yield* Avoidance.unit({ radius: 1 })
      yield* Gunner.add("gunner")
      yield* Node.process(Effect.gen(function*() {
        const { velocity } = yield* unit.follow([p(5, 0)], { speed: 2 }), delta = yield* Node.delta
        yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
      }))
      return { at: Effect.map(place.get, flat) }
    })
  }) {}
  class Root extends Node.Service<Root>()("Root", { make: Effect.gen(function*() { const tank = yield* Tank.add("tank"); return { at: Effect.map(tank.at, at => [at]) } }) }) {}
  const frames = await watch<Point[]>(Node.simulation(Root), undefined, 320)
  say("a tank with its gunner", `there after ${(frames.findIndex(f => Vec2.distance(f[0]!, p(5, 0)) < 0.01) / 60).toFixed(1)} s of 5.0`)
}

// Who stops asking holds its place. Who goes on asking makes way, and comes back.
{
  class Host extends Node.Service<Host>()("Host", {
    make: Effect.fnUntraced(function*({ asks }: { readonly asks: boolean }) {
      const place = yield* Node2D.place({ x: 4, y: 1 }), unit = yield* Avoidance.unit({ radius: 0.4 })
      if (asks) yield* Node.process(Effect.gen(function*() {
        const { velocity } = yield* unit.follow([p(4, 1)], { speed: 2 }), delta = yield* Node.delta
        yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
      }))
      return { at: Effect.map(place.get, flat) }
    })
  }) {}
  for (const asks of [true, false]) {
    // A passage of one cell and a niche beside it.
    const rows = [[0, 0, 0, 0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 1, 0, 0, 0]]
    const map = Nav.grid(rows)
    class Passer extends Node.Service<Passer>()("Passer", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 1 }), unit = yield* Avoidance.unit({ radius: 0.4 })
        const path = Nav.findPath(map, p(0, 1), p(8, 1), { radius: 0.4 })
        yield* Node.process(Effect.gen(function*() {
          if (path._tag !== "Found") return
          const { velocity } = yield* unit.follow(path.path, { speed: 2, map }), delta = yield* Node.delta
          yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
        }))
        return { at: Effect.map(place.get, flat) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() { const passer = yield* Passer.add("passer"), host = yield* Host.add("host", { asks }); return { at: Effect.all([passer.at, host.at]) } })
    }) {}
    const last = (await watch<Point[]>(Node.simulation(Root), undefined, 1200)).at(-1)!
    say(`host in a passage, ${asks ? "asks" : "stopped asking"}`, `passer at ${last[0]!.x.toFixed(2)} of 8, host at (${last[1]!.x.toFixed(2)}, ${last[1]!.y.toFixed(2)})`)
  }
}

// What makes no sense says so.
{
  const refused = async (make: Effect.Effect<any, any, any>) => {
    class Root extends Node.Service<Root>()("Root", { make: make as never }) {}
    try { await watch(Node.simulation(Root), undefined, 1); return "nothing" } catch (error) {
      let inner = error as { readonly cause?: unknown }
      while (inner.cause) inner = inner.cause as typeof inner
      return String(inner).split("\n")[0]!.slice(0, 150)
    }
  }
  say("radius 0", await refused(Avoidance.unit({ radius: 0 })))
  say("without a place", await refused(Avoidance.unit({ radius: 1 })))
  say("twice", await refused(Effect.andThen(Avoidance.unit({ radius: 1 }), Avoidance.unit({ radius: 1 }))))
  say("in make", await refused(Effect.gen(function*() { yield* Node2D.place(p(0, 0)); yield* (yield* Avoidance.unit({ radius: 1 })).steer(p(1, 0)) })))
  say("speed NaN", await refused(Effect.gen(function*() { yield* Node2D.place(p(0, 0)); const unit = yield* Avoidance.unit({ radius: 1 }); yield* Node.process(unit.steer(p(1, 0), { speed: NaN })) })))
}
