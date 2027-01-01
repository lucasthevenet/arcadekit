/** Meshes and tiles that a match of a game with `authority: "server"` makes while it runs, on links that take a while to bring them. */
import { Effect, Exit, Option, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Known, Node, Node2D, Node3D, Player } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Avoidance } from "arcadekit/navigation"
import { Body, Body3D, Joint, Shape } from "arcadekit/physics/3d"
import { Sight2D, Spatial2D } from "arcadekit/spatial"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hosted } from "../../arcadekit/test/hosted.ts"
import { hills } from "./scene.ts"
import { weightless } from "./solids.ts"

const key = "~arcadekit/Geometry"
const run = <A>(effect: Effect.Effect<A, unknown, any>) => effect.pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<A>
const sum = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0)
const orUnknown = <A, R>(value: Effect.Effect<A, Known.Unknown, R>): Effect.Effect<A | "?", never, R> => Effect.catchTag(value, "Unknown", () => Effect.succeed("?" as const))
/** All that the root of a match gives, in one view, as a page draws it or as it confirms it. What the view does not know is "?". */
const all = (view: any, confirmed = false): any => Object.fromEntries(Object.keys(view.read((root: any) => root)).map(name => {
  try {
    return [name, view.ask((root: any) => root[name], confirmed)]
  } catch (error) {
    if ((error as any)._tag === "Unknown" || (error as any).cause?._tag === "Unknown") return [name, "?"]
    throw error
  }
}))
const nameOf = ({ shape }: Body.Definition) => shape.kind === "mesh" ? shape[key] : undefined

class Rock extends Node.Service<Rock>()("Rock", {
  make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.gen(function*() {
    const boom = yield* Node.signal<number>()
    yield* Body3D.make(Body.fixed({ shape }), { x: 0, y: 0, z: 0 })
    yield* Node.process(Effect.flatMap(Node.tick, boom.emit))
    return { self: yield* Node.self, name: shape[key] }
  })
}) {}
class Solid extends Node.Service<Solid>()("Solid", {
  make: ({ body, at }: { readonly body: Body.Definition; readonly at: Body.Initial }) => Body3D.make(body, at)
}) {}
class Eyes extends Node.Service<Eyes>()("Eyes", { make: () => Effect.asVoid(Node3D.place({ x: 0, y: 0, z: 0 })) }) {}
/** A match in which a rule that no page can run ahead makes meshes. */
const quarry = (rock: Shape.Mesh, wall: Shape.Mesh, chart: Shape.Mesh) => {
  class Quarry extends Node.Service<Quarry>()("Quarry", {
    make: () => Effect.gen(function*() {
      yield* Body3D.setup({ gravity: { x: 0, y: 0, z: 0 } })
      yield* Player.each("Eyes", Eyes)
      const rocks = yield* Node.group("Rocks", Rock), latest = yield* Node.state<Node.Ref | null>(null), map = yield* Node.state<Shape.Mesh | null>(null)
      const ball = yield* Solid.add("Ball", { body: Body.dynamic({ shape: Shape.sphere(0.4) }), at: { x: 30, y: 0.3, z: 0, vx: -2.5 } })
      const cliff = yield* Solid.add("Cliff", { body: Body.fixed({ shape: hills(2, 1, 0.1) }), at: { x: 0, y: 0, z: 200 } })
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        const tick = yield* Node.tick
        if (tick === 30) yield* latest.set((yield* rocks.spawn({ shape: rock })).self)
        if (tick === 40) yield* cliff.definition.set(Body.fixed({ shape: wall }))
        if (tick === 50) yield* map.set(chart)
      }))
      return {
        ball: ball.pose.get, latest: orUnknown(latest.get), rocks: orUnknown(Effect.map(rocks.all, all => all.map(({ name }) => name))),
        cliff: Effect.map(cliff.definition.get, nameOf), map: Effect.map(map.get, mesh => mesh?.[key])
      }
    })
  }) {}
  return Node.simulation(Quarry, { authority: "server" })
}

describe("a mesh that a rule makes while the match runs", () => {
  it.effect("goes out beside the ticks, and a body waits where it will be", () => run(Effect.gen(function*() {
    const rock = hills(158, 0.1, 0.5), small = hills(2, 1, 0.2), match = hosted(quarry(rock, small, small), yield* Effect.context<never>(), ["0"], {}, () => ({}))
    const page = match.page(["0"], { rate: 125_000, trip: 0.1 })
    let comes = 0, waited = 0, rolled = 0
    for (let tick = 1; tick <= 1000; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      page.ahead(6)
      const { sure, view, echoes } = page.showing.eye(["0"])!.sees(), told = all(sure, true), ahead = all(view), here = all(sure).rocks.length > 0
      expect(told.ball).toEqual(all(page.may).ball)
      if (here) comes ||= page.showing.tick
      // Nothing speaks of the rock before it is there, and the page confirms no number of them. A reference to it is one to no node of this page.
      const none = page.showing.tick < 30 ? [] : "?"
      expect([told.rocks, told.latest?.node > 0, echoes.length > 0]).toEqual(here ? [[rock[key]], true, true] : [none, false, false])
      if (here) expect(page.differs()).toBeUndefined()
      // The mesh is 15.8 m wide and deep, however it is turned.
      if (told.ball.x < 11.5 && !here) {
        waited++
        expect(ahead.ball).toEqual(told.ball)
      } else if (told.ball.x > 12) {
        rolled++
        expect(ahead.ball.x).toBeLessThan(told.ball.x - 0.05)
      }
    }
    // 50,000 triangles are 0.9 MB, which such a link takes some seven seconds for.
    const bytes = 12 * 159 ** 2 + 24 * 158 ** 2 + 8
    expect(sum(page.parts)).toBeGreaterThan(bytes)
    expect(sum(page.parts)).toBeLessThan(bytes * 1.05)
    expect(comes).toBeGreaterThan(420)
    expect([waited > 30, rolled > 300]).toEqual([true, true])
    expect(Math.max(...page.late)).toBeLessThan(0.1)
    expect(Math.max(...page.sizes.slice(20))).toBeLessThan(500)
  })))

  it.effect("shows in nothing to a player who may not know its node, and comes when they may", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), other = Player.Id.make("1")
    // Two matches that differ in what is hidden: how large its mesh is, and where it stands.
    const [match, twin] = [40, 2].map(cells => {
      class Vault extends Node.Service<Vault>()("Vault", {
        make: ({ shape, x }: { readonly shape: Shape.Mesh; readonly x: number }) => Effect.gen(function*() {
          yield* Known.only(Effect.map(Node.tick, tick => tick < 60 ? new Set([other]) : "everybody"))
          yield* Body3D.make(Body.fixed({ shape }), { x, y: 0, z: 0 })
          return { name: shape[key] }
        })
      }) {}
      class Hall extends Node.Service<Hall>()("Hall", {
        make: () => Effect.gen(function*() {
          yield* Player.each("Eyes", Eyes)
          const vaults = yield* Node.group("Vaults", Vault)
          yield* Node.process(Effect.gen(function*() {
            yield* Random.next
            if ((yield* Node.tick) === 30) yield* vaults.spawn({ shape: hills(cells, 1, 0.5), x: cells * 10 })
          }))
          return { vaults: Effect.map(vaults.known, all => all.map(({ name }) => name)) }
        })
      }) {}
      return hosted(Node.simulation(Hall, { authority: "server" }), services, ["0", "1"], {}, () => ({}))
    }) as [ReturnType<typeof hosted>, ReturnType<typeof hosted>]
    const [mine, theirs, same] = [match.page(["0"]), match.page(["1"]), twin.page(["0"])]
    for (let tick = 1; tick <= 80; tick++) {
      match.tick()
      twin.tick()
      const packet = mine.take(), copy = same.take()
      theirs.take()
      if (tick >= 60) continue
      expect(packet).toEqual(copy)
      expect([mine.parts.at(-1), same.parts.at(-1)]).toEqual([0, 0])
      expect(mine.showing.eye(["0"])!.sure.tree.missing).toEqual([])
    }
    const name = hills(40, 1, 0.5)[key]
    expect([mine, theirs].map(page => all(page.showing.eye(page.ids)!.sure).vaults)).toEqual([[name], [name]])
    expect(sum(mine.parts)).toBe(sum(theirs.parts))
  })))

  it.effect("leaves what a state held until then in its place", () => run(Effect.gen(function*() {
    const [rock, wall, chart] = [hills(40, 0.1, 0.5), hills(41, 0.1, 0.5), hills(42, 0.1, 0.5)] as const
    const match = hosted(quarry(rock, wall, chart), yield* Effect.context<never>(), ["0"], {}, () => ({}))
    const page = match.page(["0"], { rate: 60_000, trip: 0.1 }), before = hills(2, 1, 0.1)[key], seen: string[] = []
    const say = (all: readonly unknown[]) => seen.at(-1) === String(all) || seen.push(String(all))
    for (let tick = 1; tick <= 700; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      page.ahead(6)
      const { sure } = page.showing.eye(["0"])!
      say([false, true].map(confirmed => {
        const { rocks, cliff, map } = all(sure, confirmed)
        return [
          rocks === "?" ? rocks : rocks.length, cliff === before ? "old" : cliff === wall[key] ? "new" : cliff,
          map === undefined ? "none" : map === chart[key] ? "new" : map
        ].join(" ")
      }))
    }
    // What is drawn, and what is confirmed. The rock is nearest, then the cliff. The state of the root is nowhere, so it comes last.
    expect(seen).toEqual([
      "0 old none,0 old none", "0 old none,? old none", "0 old none,? ? none", "0 old none,? ? ?",
      "1 old none,1 ? ?", "1 new none,1 new ?", "1 new new,1 new new"
    ])
    expect(page.differs()).toBeUndefined()
  })))
})

it.effect("never confirms a mesh beside a number that the room never had with it", () => run(Effect.gen(function*() {
  const old = hills(2, 1, 0.1), next = hills(78, 0.1, 0.5)
  class Map extends Node.Service<Map>()("Map", {
    make: () => Effect.gen(function*() {
      const mesh = yield* Node.state<Shape.Mesh>(old), version = yield* Node.state(1)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        if ((yield* Node.tick) !== 30) return
        yield* mesh.set(next)
        yield* version.set(2)
      }))
      return { mesh: orUnknown(Effect.map(mesh.get, mesh => mesh[key] === old[key] ? "old" : "new")), version: orUnknown(version.get) }
    })
  }) {}
  const match = hosted(Node.simulation(Map, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({}))
  const page = match.page(["0"], { rate: 125_000, trip: 0.1 }), room = new Set<string>(), confirmed = new Set<string>()
  const pair = (view: unknown, confirmed = false) => { const { mesh, version } = all(view, confirmed); return `${mesh}, ${version}` }
  for (let tick = 1; tick <= 300; tick++) {
    match.tick()
    room.add(pair(match.state.game))
    page.take()
    if (page.showing.any) confirmed.add(pair(page.showing.eye(["0"])!.sure, true))
  }
  expect([...room]).toEqual(["old, 1", "new, 2"])
  expect([...confirmed].filter(pair => !pair.includes("?") && !room.has(pair))).toEqual([])
  expect(confirmed).toContain("new, 2")
})))

it.effect("comes for a node that has ended too, because its parent still holds it", () => run(Effect.gen(function*() {
  const charts = [hills(40, 0.1, 0.5), hills(41, 0.1, 0.5), hills(42, 0.1, 0.5)], shape = hills(43, 0.1, 0.5)
  class Sign extends Node.Service<Sign>()("Sign", {
    make: () => Effect.gen(function*() {
      const chart = yield* Node.state<Shape.Mesh | null>(null), rock = yield* Node.state<Node.Ref | null>(null)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        const tick = yield* Node.tick
        if (tick % 200 === 30) yield* chart.set(charts[(tick - 30) / 200] ?? null)
        if (tick === 431) yield* Node.free
      }))
      return { chart: chart.get, rock }
    })
  }) {}
  class Road extends Node.Service<Road>()("Road", {
    make: () => Effect.gen(function*() {
      const sign = yield* Sign.add("Sign"), rocks = yield* Node.group("Rocks", Rock)
      // The sign names the rock before the page has either, and has ended when they come.
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        if ((yield* Node.tick) === 430) yield* sign.rock.set((yield* rocks.spawn({ shape })).self)
      }))
      return { chart: Effect.map(sign.chart, mesh => mesh?.[key]), rock: Effect.map(orUnknown(sign.rock.get), rock => rock !== null && rock !== "?" && rock.node > 0) }
    })
  }) {}
  const match = hosted(Node.simulation(Road, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({}))
  // The first page is there from the start, and forgets what it no longer needs. The other one joins when the sign is gone.
  const pages = [match.page(["0"], { rate: 60_000, trip: 0.1 }, [], 50_000)], seen: string[][] = [[], []]
  for (let tick = 1; tick <= 800; tick++) {
    match.tick()
    if (tick === 500) pages.push(match.page(["0"], { rate: 60_000, trip: 0.1 }))
    pages.forEach((page, i) => {
      page.take()
      if (!page.showing.any) return
      page.ahead(6)
      const { chart } = all(page.showing.eye(["0"])!.sure, true), at = chart === "?" ? chart : String(charts.findIndex(mesh => mesh[key] === chart))
      if (seen[i]!.at(-1) !== at) seen[i]!.push(at)
    })
  }
  expect(seen).toEqual([["-1", "?", "0", "?", "1", "?", "2"], ["2"]])
  for (const page of pages) {
    expect(all(page.showing.eye(["0"])!.sure).rock).toBe(true)
    expect(page.differs()).toBeUndefined()
  }
})))

it.effect("forgets geometry when it has much of it, and gets it again when it comes back", () => run(Effect.gen(function*() {
  const flat = Land.make({ width: 128, depth: 64, height: () => 0 }), draft = (seed: number): Land.Height => (_, { x, z }) => Noise.simplex(seed, { size: 4, octaves: 2 }, x, z)
  // The ground at one place has a new form every ten ticks. Some of them it had before.
  const forms = [1, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]
  class Dunes extends Node.Service<Dunes>()("Dunes", {
    make: () => Effect.gen(function*() {
      const land = yield* Land.add("Land", flat)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        const tick = yield* Node.tick, form = forms[tick / 10 - 1]
        if (form !== undefined) yield* Land.change({ x: 16, z: 16, radius: 10 }, draft(form))
      }))
      return { land }
    })
  }) {}
  const match = hosted(Node.simulation(Dunes, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({}))
  const page = match.page(["0"], undefined, [], 6000), costs: number[] = [], held: number[] = []
  for (let tick = 1; tick < 150; tick++) {
    match.tick()
    page.take()
    page.ahead(4)
    expect(page.differs()).toBeUndefined()
    held.push([...page.showing.holds].length)
    const at = Math.floor(tick / 10) - 1
    if (at >= 0) costs[at] = (costs[at] ?? 0) + page.parts.at(-1)!
  }
  // The third form was still there, and the last two were not.
  expect(forms.map((_, i) => costs[i]! > 0)).toEqual(forms.map((_, i) => i !== 2))
  expect(Math.max(...held)).toBeLessThan(8)
})))

/** What a page says after one tick of the room: what it confirms, what it draws of that, and what it has run ahead. */
interface Moment {
  /** The tick that the page was told of last. */
  readonly told: number
  readonly sure: any
  readonly drawn: any
  readonly ahead: any
  readonly room: any
  readonly heard: readonly number[]
}
/**
 * A page that runs six ticks ahead of this game on a slow link, in each tick of a while. In the end it has all of the room,
 * but for joints: those name a body by its number in the room, and that is no number of the page.
 */
const watched = (game: Parameters<typeof hosted>[0], ticks: number, { rate = 125_000, most, joints = false }: { readonly rate?: number; readonly most?: number; readonly joints?: boolean } = {}) => Effect.gen(function*() {
  const match = hosted(game, yield* Effect.context<never>(), ["0"], {}, () => ({}))
  const page = match.page(["0"], { rate, trip: 0.1 }, [], most), moments: Moment[] = []
  for (let tick = 1; tick <= ticks; tick++) {
    match.tick()
    page.take()
    if (!page.showing.any) continue
    page.ahead(6)
    const { sure, view, echoes } = page.showing.eye(["0"])!.sees()
    moments.push({ told: page.showing.tick, sure: all(sure, true), drawn: all(sure), ahead: all(view), room: all(match.state.game), heard: echoes.map(({ tick }) => tick) })
  }
  if (!joints) expect(page.differs()).toBeUndefined()
  return moments
})
/** What is said one after the other. */
const said = (moments: readonly Moment[], of: (at: Moment) => unknown) => moments.map(at => JSON.stringify(of(at))).filter((one, i, all) => one !== all[i - 1]).map(one => JSON.parse(one) as unknown)
/** A rule that no page can run ahead. */
const hidden = <R>(rule: (tick: number) => Effect.Effect<unknown, never, R>) => Node.process(Effect.andThen(Random.next, Effect.flatMap(Node.tick, rule)))
const down = { x: 0, y: -1, z: 0 }

describe("a mesh that a page was told of and waits for", () => {
  const old = hills(2, 1, 0.1), next = hills(78, 0.1, 0.5), count = (mesh: Shape.Mesh) => Shape.read(mesh).triangles.length

  it.effect("has no numbers for a rule, which cannot take that error away", () => run(Effect.gen(function*() {
    class Map extends Node.Service<Map>()("Map", {
      make: () => Effect.gen(function*() {
        const mesh = yield* Node.state<Shape.Mesh>(old), size = yield* Node.state(count(old)), broke = yield* Node.state(false), asked = yield* Node.state(0)
        yield* hidden(tick => tick === 30 ? mesh.set(next) : Effect.void)
        yield* Node.process(Effect.gen(function*() {
          yield* asked.update(n => n + 1)
          const read = yield* Effect.exit(Effect.map(mesh.get, count))
          yield* Exit.isSuccess(read) ? size.set(read.value) : broke.set(true)
        }))
        return { size: size.get, broke: broke.get, asked: asked.get }
      })
    }) {}
    const moments = yield* watched(Node.simulation(Map, { authority: "server" }), 250), waits = moments.filter(({ sure, ahead }) => sure.asked === ahead.asked)
    expect(said(moments, ({ ahead: { size, broke } }) => [size, broke])).toEqual([[count(old), false], [count(next), false]])
    // All of the rule is undone, also what it did before it read the mesh. Before and after that it runs ahead.
    expect(waits.length).toBeGreaterThan(50)
    expect(moments.filter(({ sure, ahead }) => ahead.asked === sure.asked + 6).length).toBe(moments.length - waits.length)
  })))

  it.effect("is no body yet, whoever makes one of it", () => run(Effect.gen(function*() {
    class Wall extends Node.Service<Wall>()("Wall", { make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.asVoid(Body3D.make(Body.fixed({ shape }), { x: 0, y: 0, z: 0 })) }) {}
    class Yard extends Node.Service<Yard>()("Yard", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const plan = yield* Node.state<Shape.Mesh | null>(null), walls = yield* Node.group("Walls", Wall), since = yield* Node.state(0)
        const floor = yield* Solid.add("Floor", { body: Body.fixed({ shape: old }), at: { x: 50, y: 0, z: 0 } }), hits = yield* Node.state<readonly boolean[]>([false, true])
        yield* hidden(tick => tick === 30 ? plan.set(next) : Effect.void)
        yield* Node.process(Effect.gen(function*() {
          const shape = yield* plan.get
          if (!shape) return
          yield* since.update(n => n + 1)
          const now = yield* since.get
          if (now === 20) yield* walls.spawn({ shape })
          if (now === 20) yield* floor.definition.set(Body.fixed({ shape }))
          // Both stand two ticks later.
          if (now > 22) yield* hits.set(yield* Effect.forEach([0.3, 50.3], x => Effect.map(Body3D.raycast({ x, y: 5, z: 0.2 }, down, 10), Option.isSome)))
        }))
        return { hits: hits.get }
      })
    }) {}
    expect(said(yield* watched(Node.simulation(Yard, { authority: "server" }), 300), ({ ahead }) => ahead.hits)).toEqual([[false, true], [true, true]])
  })))

  it.effect("does not let go of what lies on it, before or when it comes", () => run(Effect.gen(function*() {
    const flat = (cells: number) => hills(cells, 8 / cells, 0)
    class Ball extends Node.Service<Ball>()("Ball", {
      make: () => Effect.gen(function*() {
        const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0.3, y: 0.5, z: 0.1 }), left = yield* Node.state(0)
        yield* Node.connect(body.exited, () => left.update(n => n + 1))
        return { left: left.get, y: Effect.map(body.pose.get, ({ y }) => Math.round(y * 50) / 50), touches: Effect.map(body.touching, all => all.length) }
      })
    }) {}
    class Room extends Node.Service<Room>()("Room", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const floor = yield* Solid.add("Floor", { body: Body.fixed({ shape: flat(2) }), at: { x: 0, y: 0, z: 0 } }), ball = yield* Ball.add("Ball")
        yield* hidden(tick => tick === 60 ? floor.definition.set(Body.fixed({ shape: flat(80) })) : Effect.void)
        return ball
      })
    }) {}
    const moments = yield* watched(Node.simulation(Room, { authority: "server" }), 300)
    // The room makes the body anew, so the ball leaves the one and comes to the other.
    expect(said(moments, ({ room }) => room.left)).toEqual([0, 1])
    expect(said(moments, ({ ahead }) => [ahead.left, ahead.y])).toEqual([[0, 0.5], [1, 0.5]])
    expect(said(moments, ({ sure }) => sure.touches)).toEqual([1, "?", 1])
    expect(said(moments, ({ drawn }) => drawn.touches)).toEqual([1])
  })))

  it.effect("leaves a world of entities as it was, and none of its systems runs ahead", () => run(Effect.gen(function*() {
    const bodies = Query.make({ read: Body.parts }), Bodies = World.define(weightless)
    class Island extends Node.Service<Island>()("Island", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const world = yield* World.add("World", Bodies, world => {
          world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.sphere(0.4) }), { x: 0, y: 0, z: 0, vx: 1 }))
        })
        yield* hidden(tick => tick === 30 ? world.change(world => { world.spawn(Body.prefab, Body.at(Body.fixed({ shape: next }), { x: 50, y: 0, z: 0 })) }) : Effect.void)
        return { bodies: Effect.map(world.view, world => world.rows(bodies).map(({ pose }) => pose.x)) }
      })
    }) {}
    const moments = yield* watched(Node.simulation(Island, { authority: "server" }), 250), waits = moments.filter(({ sure }) => sure.bodies === "?"), last = moments.at(-1)!
    expect(waits.length).toBeGreaterThan(50)
    for (const { drawn, ahead } of waits) expect([ahead.bodies, drawn.bodies]).toEqual([waits[0]!.drawn.bodies, waits[0]!.drawn.bodies])
    expect(waits[0]!.drawn.bodies).toHaveLength(1)
    expect(last.sure.bodies).toHaveLength(2)
    expect(last.ahead.bodies[0]).toBeGreaterThan(last.sure.bodies[0])
  })))

  it.effect("holds what hangs on its body, wherever that is", () => run(Effect.gen(function*() {
    class Beam extends Node.Service<Beam>()("Beam", {
      make: ({ shape, x }: { readonly shape: Shape.Mesh; readonly x: number }) => Effect.gen(function*() {
        return { ...yield* Body3D.make(Body.fixed({ shape }), { x, y: 40, z: 0 }), self: yield* Node.self }
      })
    }) {}
    const lamp = (beam: Node.Ref, x: number, length: number) => ({
      body: Body.dynamic({ shape: Shape.sphere(0.2), joints: [Joint.rope({ parent: Body3D.entity(beam), length })] }), at: { x, y: 40 - length, z: 0 }
    })
    class Gate extends Node.Service<Gate>()("Gate", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const beam = yield* Beam.add("Beam", { shape: old, x: 0 }), more = yield* Node.group("More", Beam), lamps = yield* Node.group("Lamps", Solid)
        yield* lamps.spawn(lamp(beam.self, 0, 2))
        yield* hidden(tick => Effect.gen(function*() {
          if (tick === 30) yield* beam.definition.set(Body.fixed({ shape: next }))
          // Its rope is so long that it hangs far below the place of the one that is not here.
          if (tick === 30) yield* lamps.spawn(lamp((yield* more.spawn({ shape: hills(79, 0.1, 0.5), x: 200 })).self, 200, 30))
        }))
        return { lamps: Effect.flatMap(lamps.all, all => Effect.all(all.map(({ pose }) => Effect.map(pose.get, ({ y }) => y)))), more: orUnknown(Effect.map(more.all, all => all.length)), beam: Effect.map(beam.definition.get, nameOf) }
      })
    }) {}
    const moments = yield* watched(Node.simulation(Gate, { authority: "server" }), 300, { joints: true }), waits = [moments.filter(({ sure }) => sure.beam === "?"), moments.filter(({ sure }) => sure.more === "?")]
    expect(waits.map(({ length }) => length > 50)).toEqual([true, true])
    waits.forEach((those, i) => { for (const { sure, ahead } of those) expect(ahead.lamps[i]).toBe(sure.lamps[i]) })
    expect(said(moments, ({ sure }) => [sure.beam !== "?", sure.more]).at(-1)).toEqual([true, 1])
  })))
})

describe("a node that is held back until its mesh is there", () => {
  const shape = hills(78, 0.1, 0.5)
  class Hull extends Node.Service<Hull>()("Hull", { make: () => Effect.asVoid(Body3D.make(Body.fixed({ shape: Shape.box(2, 2, 2) }), { x: 0, y: 0, z: 0 })) }) {}
  const meadow = Land.make({ width: 64, depth: 64, at: { x: 200, z: 0 }, height: () => 0 })
  /** Its body is no mesh, and belongs to a node below it. So does its land. */
  class Truck extends Node.Service<Truck>()("Truck", {
    make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.as(Effect.andThen(Hull.add("Hull"), Land.add("Meadow", meadow)), { looks: shape[key] })
  }) {}

  it.effect("is missed by every rule that asks for its body, for its land or for all of its class", () => run(Effect.gen(function*() {
    class Yard extends Node.Service<Yard>()("Yard", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const trucks = yield* Node.group("Trucks", Truck), clear = yield* Node.state(0), none = yield* Node.state(0), lost = yield* Node.state(0), bare = yield* Node.state(0), beside = yield* Node.state(0)
        yield* hidden(tick => tick === 30 ? trucks.spawn({ shape }) : Effect.void)
        yield* Node.process(Effect.gen(function*() {
          if (Option.isNone(yield* Body3D.raycast({ x: 0.3, y: 5, z: 0.2 }, down, 10))) yield* clear.update(n => n + 1)
        }))
        yield* Node.process(Effect.gen(function*() {
          const all = yield* Effect.exit(trucks.all)
          if (Exit.isFailure(all)) yield* lost.update(n => n + 1)
          else if (all.value.length === 0) yield* none.update(n => n + 1)
        }))
        yield* Node.process(Effect.flatMap(Land.at(220, 9), place => place._tag === "Outside" ? bare.update(n => n + 1) : Effect.void))
        yield* Node.process(Effect.andThen(Body3D.raycast({ x: 9, y: 5, z: 0 }, down, 10), Effect.andThen(Land.at(99, 0), beside.update(n => n + 1))))
        // The type says that this has an answer, so what only looks gets one.
        const count: Effect.Effect<number> = Effect.map(trucks.all, all => all.length)
        return { count, clear: clear.get, none: none.get, lost: lost.get, bare: bare.get, beside: beside.get }
      })
    }) {}
    const moments = yield* watched(Node.simulation(Yard, { authority: "server" }), 250), waits = moments.filter(({ told, drawn }) => told >= 30 && drawn.count === 0)
    expect(waits.length).toBeGreaterThan(50)
    for (const { sure, drawn, ahead } of waits) {
      expect(sure.count).toBe("?")
      expect([ahead.clear, ahead.none, ahead.lost, ahead.bare]).toEqual([drawn.clear, drawn.none, 0, drawn.bare])
      // Nothing is missing beside it, so rules go on there.
      expect(ahead.beside).toBe(drawn.beside + 6)
    }
    expect(said(moments, ({ sure }) => sure.count)).toEqual([0, "?", 1])
    expect(moments.at(-1)!.room).toMatchObject({ clear: 30, none: 29, lost: 0, bare: 29 })
  })))

  it.effect("is missed by whoever looks for one near them, walks around others or asks who sees them", () => run(Effect.gen(function*() {
    class Post extends Node.Service<Post>()("Post", {
      make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.gen(function*() {
        yield* Node2D.place({ x: 0, y: 1 })
        yield* Spatial2D.member()
        yield* Sight2D.eye({ range: 100, for: Known.everybody })
        yield* Avoidance.unit({ radius: 1 })
        return { looks: shape[key] }
      })
    }) {}
    class Walker extends Node.Service<Walker>()("Walker", {
      make: () => Effect.gen(function*() {
        const place = yield* Node2D.place({ x: -30, y: 0 }), unit = yield* Avoidance.unit({ radius: 0.5 }), unseen = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          const velocity = yield* unit.steer({ x: 9, y: 0 }), delta = yield* Node.delta
          yield* place.update(at => ({ ...at, x: at.x + velocity.x * delta, y: at.y + velocity.y * delta }))
        }))
        yield* Node.process(Effect.flatMap(Sight2D.near, those => those === "everybody" ? Effect.void : unseen.update(n => n + 1)))
        return { place: place.get, unseen: unseen.get }
      })
    }) {}
    class Path extends Node.Service<Path>()("Path", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const posts = yield* Node.group("Posts", Post), walker = yield* Walker.add("Walker"), alone = yield* Node.state(0)
        yield* hidden(tick => tick === 30 ? posts.spawn({ shape }) : Effect.void)
        yield* Node.process(Effect.flatMap(Spatial2D.nearest(Post), near => Option.isNone(near) ? alone.update(n => n + 1) : Effect.void))
        return { posts: orUnknown(Effect.map(posts.all, all => all.length)), walker: walker.place, unseen: walker.unseen, alone: alone.get }
      })
    }) {}
    const moments = yield* watched(Node.simulation(Path, { authority: "server" }), 280), waits = moments.filter(({ sure }) => sure.posts === "?")
    expect(waits.length).toBeGreaterThan(50)
    for (const { drawn, ahead } of waits) expect([ahead.walker, ahead.alone, ahead.unseen]).toEqual([drawn.walker, drawn.alone, drawn.unseen])
    // It went around the post, and the page runs ahead again.
    expect(Math.min(...moments.map(({ room }) => room.walker.y))).toBeLessThan(-0.3)
    expect(moments.at(-1)!.room).toMatchObject({ alone: 30, unseen: 29 })
    expect(moments.at(-1)!.ahead.walker.x).toBeGreaterThan(moments.at(-1)!.drawn.walker.x + 0.5)
  })))

  it.effect("is missed at once by what the page has run ahead by then", () => run(Effect.gen(function*() {
    class Post extends Node.Service<Post>()("Post", {
      make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.as(Effect.andThen(Node2D.place({ x: 0, y: 1 }), Spatial2D.member()), { looks: shape[key] })
    }) {}
    class Path extends Node.Service<Path>()("Path", {
      make: () => Effect.gen(function*() {
        yield* Player.each("Eyes", Eyes)
        const posts = yield* Node.group("Posts", Post), alone = yield* Node.state(0)
        yield* hidden(tick => tick === 30 ? posts.spawn({ shape }) : Effect.void)
        // The room finds it a tick later, so the tick in which it came is the same with and without it.
        yield* Node.process(Effect.flatMap(Spatial2D.nearest(Post), near => Option.isNone(near) ? alone.update(n => n + 1) : Effect.void))
        return { posts: orUnknown(Effect.map(posts.all, all => all.length)), alone: alone.get }
      })
    }) {}
    // The link is so fast that the packet of that tick comes alone.
    const waits = (yield* watched(Node.simulation(Path, { authority: "server" }), 200, { rate: 2e6 })).filter(({ sure }) => sure.posts === "?")
    expect(waits[0]).toMatchObject({ told: 30, drawn: { alone: 30 }, ahead: { alone: 30 } })
  })))

  it.effect("says nothing to a player of what is hidden in it, or of a mesh that is hidden", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), other = Player.Id.make("1")
    // They differ in the body below the truck, in what its driver has and in the map of the other player.
    const [match, twin] = [40, 2].map(cells => {
      const secret = hills(cells, 1, 0.5)
      class Cargo extends Node.Service<Cargo>()("Cargo", {
        make: () => Effect.gen(function*() {
          yield* Known.only(Effect.succeed(new Set([other])))
          const chart = yield* Node.state<Shape.Mesh | null>(null)
          yield* hidden(tick => tick === 40 ? chart.set(secret) : Effect.void)
          yield* Body3D.make(Body.fixed({ shape: Shape.sphere(cells) }), { x: cells, y: 0, z: 0 })
        })
      }) {}
      class Van extends Node.Service<Van>()("Van", {
        make: ({ shape }: { readonly shape: Shape.Mesh }) => Effect.gen(function*() {
          const cargo = yield* Node.group("Cargo", Cargo), map = yield* Node.state<Shape.Mesh | null>(null, { known: Effect.succeed(new Set([other])) })
          yield* cargo.spawn()
          yield* hidden(tick => tick === 40 ? map.set(secret) : Effect.void)
          return { looks: shape[key] }
        })
      }) {}
      class Yard extends Node.Service<Yard>()("Yard", {
        make: () => Effect.gen(function*() {
          yield* Player.each("Eyes", Eyes)
          const vans = yield* Node.group("Vans", Van)
          yield* hidden(tick => tick === 30 ? vans.spawn({ shape }) : Effect.void)
          return { vans: orUnknown(Effect.map(vans.all, all => all.length)) }
        })
      }) {}
      return hosted(Node.simulation(Yard, { authority: "server" }), services, ["0", "1"], {}, () => ({}))
    }) as [ReturnType<typeof hosted>, ReturnType<typeof hosted>]
    const line = { rate: 125_000, trip: 0.1 }, [mine, theirs, same] = [match.page(["0"], line), match.page(["1"], line), twin.page(["0"], line)], seen: unknown[] = []
    for (let tick = 1; tick <= 250; tick++) {
      match.tick()
      twin.tick()
      const packet = mine.take()
      expect(packet).toEqual(same.take())
      expect(mine.parts.at(-1)).toBe(same.parts.at(-1))
      theirs.take()
      if (mine.showing.any) seen.push(all(mine.showing.eye(["0"])!.sure, true).vans)
    }
    expect(seen.filter((one, i) => one !== seen[i - 1])).toEqual([0, "?", 1])
    expect(sum(theirs.parts)).toBeGreaterThan(sum(mine.parts))
  })))
})

describe("geometry that a link has to bring", () => {
  const first = hills(60, 0.1, 0.5), second = hills(61, 0.1, 0.5), old = hills(2, 1, 0.1)
  /** What the page confirms of the chart of this game: the number of the mesh in the list, or that it cannot say. */
  const charted = (page: { readonly showing: { readonly any: boolean; eye(ids: readonly string[]): any } }) => {
    if (!page.showing.any) return undefined
    const { chart } = all(page.showing.eye(["0"]).sure, true)
    return chart === "?" ? chart : [old, first, second].findIndex(mesh => mesh[key] === chart)
  }
  const atlas = (changes: Readonly<Record<number, Shape.Mesh>>) => {
    class Sheet extends Node.Service<Sheet>()("Sheet", {
      make: () => Effect.gen(function*() {
        const chart = yield* Node.state<Shape.Mesh>(old)
        yield* hidden(tick => changes[tick] ? chart.set(changes[tick]) : Effect.void)
        return chart
      })
    }) {}
    class Atlas extends Node.Service<Atlas>()("Atlas", {
      make: () => Effect.gen(function*() {
        // A page does not start without what the game itself names, and a member of a group is no such thing.
        const sheets = yield* Node.group("Sheets", Sheet)
        yield* sheets.spawn()
        return { chart: Effect.flatMap(sheets.all, ([sheet]) => Effect.map(sheet!.get, mesh => mesh[key])) }
      })
    }) {}
    return Node.simulation(Atlas, { authority: "server" })
  }

  it.effect("comes also when both ends forget much while it was only named, or when it was not wanted for a while", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), never: number[] = []
    for (let gap = 1; gap <= 120; gap += 7) {
      const match = hosted(atlas({ 30: first, [30 + gap]: second, 300: first }), services, ["0"], {}, () => ({})), page = match.page(["0"], { rate: 125_000, trip: 0.1 }, [], 50_000)
      const after = (ticks: number) => {
        while (match.state.tick < ticks) {
          match.tick()
          page.take()
        }
        return charted(page)
      }
      if (after(299) !== 2 || after(500) !== 1) never.push(gap)
    }
    expect(never).toEqual([])
  })))

  it.effect("is waited for by a player who joins late, and not again by one who comes back with it", () => run(Effect.gen(function*() {
    const match = hosted(atlas({ 30: first, 150: second }), yield* Effect.context<never>(), ["0"], {}, () => ({})), line = { rate: 125_000, trip: 0.1 }
    const pages = [match.page(["0"], line)], seen: unknown[][] = [[], [], [], []]
    for (let tick = 1; tick <= 400; tick++) {
      match.tick()
      // One comes back while the second mesh is on its way, and one when they have it.
      if (tick === 160) pages.push(match.page(["0"], line), match.page(["0"], line, [...pages[0]!.showing.holds]))
      if (tick === 300) pages.push(match.page(["0"], line, [...pages[0]!.showing.holds]))
      pages.forEach((page, i) => {
        page.take()
        const now = charted(page)
        if (now !== undefined && now !== seen[i]!.at(-1)) seen[i]!.push(now)
      })
    }
    expect(seen).toEqual([[0, "?", 1, "?", 2], ["?", 2], ["?", 2], [2]])
    const [both, late, back, whole] = pages.map(({ parts }) => sum(parts)) as [number, number, number, number]
    expect([both > late * 1.9, back, whole]).toEqual([true, late, 0])
  })))

  it.effect("is not brought by a signal, which is heard once it is there", () => run(Effect.gen(function*() {
    class Cannon extends Node.Service<Cannon>()("Cannon", {
      make: () => Effect.gen(function*() {
        const boom = yield* Node.signal<Shape.Mesh>(), chart = yield* Node.state<Shape.Mesh | null>(null)
        yield* hidden(tick => tick === 30 || tick === 200 ? boom.emit(first) : tick === 40 ? chart.set(first) : Effect.void)
        return { chart: Effect.map(chart.get, mesh => mesh?.[key]) }
      })
    }) {}
    expect((yield* watched(Node.simulation(Cannon, { authority: "server" }), 250)).flatMap(({ heard }) => heard)).toEqual([200])
  })))
})
