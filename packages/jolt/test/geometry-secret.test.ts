/** Meshes and tiles that a match of a game with `authority: "server"` makes while it runs, on links that take a while to bring them. */
import { Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Known, Node, Node3D, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hosted } from "../../arcadekit/test/hosted.ts"
import { hills } from "./scene.ts"

const key = "~arcadekit/Geometry"
const run = <A>(effect: Effect.Effect<A, unknown, any>) => effect.pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<A>
const sum = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0)
const orUnknown = <A, R>(value: Effect.Effect<A, Known.Unknown, R>): Effect.Effect<A | "?", never, R> => Effect.catchTag(value, "Unknown", () => Effect.succeed("?" as const))
/** All that the root of a match gives, in one view. What the view does not know is "?", as a page is told. */
const all = (view: any): any => Object.fromEntries(Object.keys(view.read((root: any) => root)).map(name => {
  try {
    return [name, view.read((root: any) => root[name])]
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
      const { sure, view, echoes } = page.showing.eye(["0"])!.sees(), told = all(sure), ahead = all(view), here = told.rocks.length > 0
      expect(told.ball).toEqual(all(page.may).ball)
      if (here) comes ||= page.showing.tick
      // Nothing speaks of the rock before it is there. A reference to it is one to no node of this page.
      expect([told.rocks, told.latest?.node > 0, echoes.length > 0]).toEqual(here ? [[rock[key]], true, true] : [[], false, false])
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
      const { sure } = page.showing.eye(["0"])!, { rocks, cliff, map } = all(sure)
      say([
        rocks === "?" ? 0 : rocks.length, cliff === before ? "old" : cliff === wall[key] ? "new" : cliff,
        map === undefined ? "none" : map === chart[key] ? "new" : map, sure.tree.missing.length
      ])
    }
    // The rock is nearest, then the cliff. The state of the root is nowhere, so it has no area and comes last.
    expect(seen).toEqual(["0,old,none,0", "0,old,none,1", "0,old,none,2", "1,old,none,1", "1,new,none,0", "1,new,new,0"])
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
  const pair = (view: unknown) => { const { mesh, version } = all(view); return `${mesh}, ${version}` }
  for (let tick = 1; tick <= 300; tick++) {
    match.tick()
    room.add(pair(match.state.game))
    page.take()
    if (page.showing.any) confirmed.add(pair(page.showing.eye(["0"])!.sure))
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
      const at = String(charts.findIndex(mesh => mesh[key] === all(page.showing.eye(["0"])!.sure).chart))
      if (seen[i]!.at(-1) !== at) seen[i]!.push(at)
    })
  }
  expect(seen).toEqual([["-1", "0", "1", "2"], ["2"]])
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
