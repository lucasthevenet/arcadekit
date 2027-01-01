/** Craters in a game with `authority: "server"`: each page has the ground of the room, or knows where it is still missing. */
import { Effect, Option, Random } from "effect"
import { describe, expect, it, vi } from "@effect/vitest"
import { Input, Known, Node, Node3D, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { hosted } from "../../arcadekit/test/hosted.ts"
import { Tile } from "../../arcadekit/dist/land/tile.js"
import { differing, partsOf, squareOf } from "../../arcadekit/dist/land/value.js"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hills } from "./scene.ts"

const Move = Input.actions("Move", { X: Input.axis({ steps: 10 }), Dig: Input.button() })
const wide = Land.make({ width: 1024, depth: 64, height: x => x / 64 })
const bowl = (depth: number): Land.Height => (now, { distance }) => now === undefined ? now : now - depth * (1 - distance / 7)

/** What the match digs in a tick, whatever the players do. No page can say where, because the room draws a number first. */
type Craters = Readonly<Record<number, readonly (Land.Circle & { readonly depth?: number })[]>>
/** Players walk along x, each on a line of their own and so far apart, and dig 10 m ahead of them. */
function battle(craters: Craters) {
  class Walker extends Node.Service<Walker>()("Walker", {
    make: () => Effect.gen(function*() {
      const { slot } = yield* Player.Me, at = yield* Node3D.place({ x: slot * 300 - 400, y: 0, z: slot * 4 })
      yield* Node.process(Effect.gen(function*() {
        const { X, Dig } = yield* Input.read(Move), now = yield* at.get, x = now.x + X * 2
        if (Dig) yield* Land.change({ x: x + 10, z: now.z, radius: 7 }, bowl(1))
        const ground = yield* Land.at(x, now.z)
        yield* at.set({ ...now, x, y: ground._tag === "Ground" ? ground.height : -100 })
      }))
      return { at: at.get }
    })
  }) {}
  class Front extends Node.Service<Front>()("Front", {
    make: () => Effect.gen(function*() {
      const land = yield* Land.add("Land", wide)
      const walkers = yield* Player.each("Walkers", Walker)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        for (const { depth = 2, ...circle } of craters[yield* Node.tick] ?? []) yield* Land.change(circle, bowl(depth))
      }))
      return { land, walkers: walkers.all }
    })
  }) {}
  return Node.simulation(Front, { input: [Move], authority: "server" })
}
type Match = ReturnType<typeof hosted>
type Page = ReturnType<Match["page"]>
/** The land in the state of a match, which only a renderer gets. */
const landIn = (view: any): Land.Land => view.read((root: any) => root.land.shown)
const poses = (view: any): readonly { readonly x: number; readonly y: number }[] => view.read((root: any) => Effect.flatMap(root.walkers, (all: any) => Effect.all(all.map(({ at }: any) => at))))
/** The tiles in which the page has another ground than the room had in that tick, and that are in no area that waits. */
const wrong = (page: Page) => {
  const { sure } = page.showing.eye(page.ids)!, here = landIn(sure), { grid } = partsOf(here)
  return differing(here, landIn(page.may)).filter(tile => {
    const { min } = squareOf(grid, tile)
    return sure.read(() => Land.here(min.x, min.z))
  })
}
const run = <A>(effect: Effect.Effect<A, unknown, any>) => effect.pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<A>

describe("what a page knows of the ground", () => {
  it.effect("has the same height of a node for a page that comes after a crater", () => run(Effect.gen(function*() {
    class Post extends Node.Service<Post>()("Post", {
      make: ({ y }: { readonly y: number }) => Effect.gen(function*() {
        const sum = yield* Node.state(0)
        yield* Node.process(sum.update(all => all + y))
        return { y }
      })
    }) {}
    class Hill extends Node.Service<Hill>()("Hill", {
      make: () => Effect.gen(function*() {
        yield* Land.add("Land", Land.make({ width: 64, depth: 64, height: () => 10 }))
        const posts = yield* Node.group("Posts", Post)
        yield* Player.each("Walkers", Node.implement(Node.Contract<{ readonly Watcher: true }, {}>()("Watcher"), { make: () => Effect.succeed({}) }))
        yield* Node.process(Effect.gen(function*() {
          const tick = yield* Node.tick
          if (tick === 5 || tick === 15) {
            const place = yield* Land.at(0, 0)
            yield* posts.spawn({ y: place._tag === "Ground" ? place.height : -99 })
          }
          if (tick === 10 || tick === 18) yield* Land.change({ x: 0, z: 0, radius: 6 }, now => now === undefined ? now : now - 4)
        }))
        return { posts: Effect.map(posts.all, all => all.map(({ y }) => y)) }
      })
    }) {}
    const match = hosted(Node.simulation(Hill, { authority: "server" }), yield* Effect.context<never>(), ["0", "1"], {}, () => ({})), early = match.page(["0"]), late = match.page(["1"])
    for (let tick = 1; tick <= 40; tick++) {
      match.tick()
      for (const page of tick < 20 ? [early] : [early, late]) {
        page.take()
        if (!page.showing.any) continue
        page.ahead(4)
        expect(page.differs(), `page ${page.ids.join()} in tick ${tick}`).toBeUndefined()
      }
    }
    for (const view of [match.state.game, ...[early, late].map(page => page.showing.eye(page.ids)!.sure)] as any[]) {
      expect(view.read((root: any) => root.posts)).toEqual([10, 6])
    }
  })))

  it.effect("is that of the room, or waits, on a slow line too", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), ids = ["0", "1", "2"]
    let seed = 1
    const draw = () => (seed = seed * 48271 % 2147483647) / 2147483647
    const crater = () => ({ x: draw() * 1000 - 500, z: draw() * 60 - 30, radius: 7 })
    // One every few ticks, and now and then more than the line can bring at once.
    const craters = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i * 5 + 3, Array.from({ length: i % 20 === 10 ? 80 : 1 }, crater)]))
    const match = hosted(battle(craters), services, ids, {}, (tick, id) => ({
      [Move.X.id]: Math.floor(tick / 80 + Number(id)) % 2 === 0 ? 1 : -1, [Move.Dig.id]: tick % 40 === Number(id) * 7
    }))
    const line = { rate: 125_000, trip: 0.1 }, pages = [match.page(["0"], line), match.page(["1"]), match.page(["2"], line), match.page(["0", "1"], line)]
    let waits = 0, known = 0
    for (let tick = 1; tick <= 330; tick++) {
      match.tick()
      for (const page of pages) {
        page.take()
        if (!page.showing.any) continue
        page.ahead(8)
        expect(wrong(page), `${page.ids.join()} in tick ${tick}`).toEqual([])
        if (page.showing.eye(page.ids)!.sure.tree.missing.length > 0) waits++
        else known++
      }
    }
    expect(Math.min(waits, known)).toBeGreaterThan(100)
  })))

  it.effect("is the same for each player of a page, and comes once", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>()
    const match = hosted(battle({ 30: [{ x: -340, z: 0, radius: 7 }] }), services, ["0", "1"], {}, () => ({}))
    const pages = [["0"], ["0", "1"]].map(ids => match.page(ids))
    for (let tick = 0; tick < 60; tick++) {
      match.tick()
      for (const page of pages) page.take()
    }
    const { name } = landIn(match.state.game)
    expect(name).not.toBe(wide.name)
    expect([["0"], ["1"], ["0", "1"]].map(ids => landIn(pages[1]!.showing.eye(ids)!.sure).name)).toEqual([name, name, name])
    const [one, both] = pages.map(({ parts }) => parts.reduce((sum, size) => sum + size, 0))
    expect(one).toBeGreaterThan(300)
    expect(both).toBe(one)
  })))

  it.effect("is worked out and written once for all who lack the same part of it", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), line = { rate: 20_000, trip: 0.1 }
    const craters = Array.from({ length: 12 }, (_, i) => ({ x: 80 + i * 32, z: 5, radius: 7 }))
    const match = hosted(battle({ 30: craters }), services, ["0", "1"], {}, () => ({})), pages = ["0", "1"].map(id => match.page([id], line))
    const told = () => pages.map(({ telling }) => (telling as any).eyes[0]?.root)
    let waits = 0
    for (let tick = 0; tick < 90; tick++) {
      match.tick()
      for (const page of pages) page.take()
      const [one, other] = told()
      expect(one).toBeDefined()
      expect(one === other, `in tick ${tick}`).toBe(true)
      if (pages[0]!.showing.any && pages[0]!.showing.eye(["0"])!.sure.tree.missing.length > 0) waits++
    }
    expect(waits).toBeGreaterThan(10)
    for (const page of pages) expect(page.differs()).toBeUndefined()
  })))

  it.effect("comes for one land ahead of the next, where a crater goes over their border", () => run(Effect.gen(function*() {
    const [west, east] = [0, 128].map(x => Land.make({ width: 128, depth: 64, at: { x, z: 0 }, height: () => 0 })) as [Land.Land, Land.Land]
    class Walker extends Node.Service<Walker>()("Walker", { make: () => Effect.asVoid(Node3D.place({ x: -50, y: 0, z: 0 })) }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: () => Effect.gen(function*() {
        const lands = [yield* Land.add("West", west), yield* Land.add("East", east)]
        yield* Player.each("Walkers", Walker)
        yield* Node.process(Effect.gen(function*() {
          yield* Random.next
          if ((yield* Node.tick) === 20) yield* Land.change({ x: 64, z: 0, radius: 30 }, (now, at) => now === undefined ? now : now - 4 - Noise.simplex(5, { size: 3, octaves: 2 }, at.x, at.z))
        }))
        return { lands: Effect.all(lands.map(({ shown }) => shown)) }
      })
    }) {}
    const match = hosted(Node.simulation(Field, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({})), page = match.page(["0"], { rate: 20_000, trip: 0.1 })
    const lands = (view: any) => view.read((root: any) => root.lands) as unknown as readonly Land.Land[], seen = new Set<string>()
    for (let tick = 0; tick < 120; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      page.ahead(4)
      const [one, other] = lands(page.showing.eye(["0"])!.sure)
      seen.add(`${one!.name !== west.name} ${other!.name !== east.name}`)
    }
    // For a while the ground does not meet, and the page goes on all the same.
    expect([...seen]).toEqual(["false false", "true false", "true true"])
    expect(page.differs()).toBeUndefined()
  })))

  it.effect("takes no bytes for a crater that it saw coming, and is not corrected", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), dug = (tick: number) => ({ [Move.X.id]: 0.1, [Move.Dig.id]: tick === 30 || tick === 45 })
    // Nobody saw the last crater coming, and it is on a tile that the page digs in too.
    const match = hosted(battle({ 90: [{ x: -384, z: 0, radius: 7 }] }), services, ["0"], {}, dug)
    const page = match.page(["0"], { rate: 1e6, trip: 0.1 })
    const to = (last: number) => {
      const from = page.parts.length
      while (match.state.tick < last) {
        match.tick()
        page.take()
        if (page.showing.any) page.ahead(12)
      }
      return page.parts.slice(from).reduce((sum, size) => sum + size, 0)
    }
    expect(to(80)).toBe(0)
    expect(landIn(match.state.game).name).not.toBe(wide.name)
    expect(landIn(page.showing.eye(["0"])!.sure).name).toBe(landIn(match.state.game).name)
    expect(page.showing.progress().mispredicted).toBe(0)
    // A crater that is told takes its names and little more.
    const sizes = page.sizes.slice(20)
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(200)
    expect(to(120)).toBeGreaterThan(300)
    expect(landIn(page.showing.eye(["0"])!.sure).name).toBe(landIn(match.state.game).name)
    expect(page.showing.progress().mispredicted).toBeGreaterThan(0)
  })))

  it.effect("is told and compared without a look at all of its tiles", () => run(Effect.gen(function*() {
    // Once there is a mesh, the room looks for meshes in all that it tells of.
    hills(2, 1, 0.1)
    const craters = { 20: [{ x: -340, z: 0, radius: 7 }], 30: [{ x: 200, z: 0, radius: 7 }] }, dug = (tick: number) => ({ [Move.Dig.id]: tick === 40 })
    const match = hosted(battle(craters), yield* Effect.context<never>(), ["0"], {}, dug), page = match.page(["0"])
    const to = (last: number) => {
      while (match.state.tick < last) {
        match.tick()
        page.take()
        if (page.showing.any) page.ahead(4)
      }
    }
    // The name of the first land takes all of its tiles, once.
    to(10)
    const { get } = Object.getOwnPropertyDescriptor(Tile.prototype, "digest")!, asked = new Set<Tile>()
    const digest = vi.spyOn(Tile.prototype, "digest", "get").mockImplementation(function(this: Tile) {
      asked.add(this)
      return get!.call(this)
    })
    to(60)
    digest.mockRestore()
    expect(landIn(page.showing.eye(["0"])!.sure).name).toBe(landIn(match.state.game).name)
    // Three craters are in a few tiles. Whoever asks a land for its name looks at all 99.
    expect(asked.size).toBeGreaterThan(3)
    expect(asked.size).toBeLessThan(99)
  })))

  it.effect("leaves no names of tiles behind that other craters replaced before they came", () => run(Effect.gen(function*() {
    // Ten tiles change all the time, and the line brings few of them before they do so again.
    const craters = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [i + 3, [{ x: (i * 37) % 160 - 400, z: 0, radius: 7, depth: 0.1 }]]))
    const match = hosted(battle(craters), yield* Effect.context<never>(), ["0"], {}, () => ({})), page = match.page(["0"], { rate: 6000, trip: 0.1 })
    /** How many tiles it knows by name and does not have. Nobody can see that but by what it takes. */
    const names = () => [...(page.showing as any).geometry.values()].filter(({ found }: any) => !found).length
    let most = 0, waits = 0
    const to = (last: number) => {
      while (match.state.tick < last) {
        match.tick()
        page.take()
        if (!page.showing.any) continue
        page.ahead(4)
        expect(wrong(page)).toEqual([])
        most = Math.max(most, names())
        if (page.showing.eye(["0"])!.sure.tree.missing.length > 0) waits++
      }
    }
    to(900)
    expect(waits).toBeGreaterThan(800)
    expect(most).toBeLessThan(150)
    to(1500)
    expect([names(), landIn(page.showing.eye(["0"])!.sure).name]).toEqual([0, landIn(match.state.game).name])
  })))

  it.effect("comes with the nearest first after 500 craters, and only once", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), ids = ["0"]
    const craters = { 1: Array.from({ length: 500 }, (_, i) => ({ x: (i * 37) % 1000 - 500, z: (i * 13) % 60 - 30, radius: 7, depth: 0.5 })) }
    const match = hosted(battle(craters), services, ids, {}, () => ({ [Move.X.id]: 0.1 })), line = { rate: 125_000, trip: 0.1 }
    match.tick()
    const page = match.page(ids, line), loading: { readonly got: number; readonly of: number }[] = [], here: boolean[] = []
    let first = 0
    for (let tick = 0; tick < 200; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      first ||= tick
      page.ahead(6)
      expect(wrong(page)).toEqual([])
      if (page.showing.loading) loading.push(page.showing.loading)
      const { sure } = page.showing.eye(ids)!, { x } = poses(sure)[0]!
      here.push(sure.read(() => Land.here(x, 0)), sure.read(() => Land.here(400, 0)))
    }
    // The match is there with the first packet, and its land after that.
    expect(first).toBeLessThan(10)
    expect(page.showing.loading).toBeUndefined()
    expect(loading.length).toBeGreaterThan(10)
    expect(loading.every(({ got, of }, i) => got < of && got >= (loading[i - 1]?.got ?? 0))).toBe(true)
    const near = here.filter((_, i) => i % 2 === 0), far = here.filter((_, i) => i % 2 === 1)
    expect(far[0]).toBe(false)
    expect(near.indexOf(true)).toBeLessThan(far.indexOf(true))
    expect(Math.max(...page.late)).toBeLessThan(0.1)
    expect(landIn(page.showing.eye(ids)!.sure).name).toBe(landIn(match.state.game).name)
    // Whoever comes back with that gets nothing twice.
    const back = match.page(ids, line, [...page.showing.holds])
    for (let tick = 0; tick < 10; tick++) {
      match.tick()
      back.take()
    }
    expect(back.parts.reduce((sum, size) => sum + size, 0)).toBe(0)
    expect(landIn(back.showing.eye(ids)!.sure).name).toBe(landIn(match.state.game).name)
  })))
})

describe("a page that waits for the ground at a place", () => {
  const down = { x: 0, y: -1, z: 0 }, along = { x: 1, y: 0, z: 0 }, unit = Shape.sphere(0.5), same: Land.Height = now => now
  /** What a rule asks, and whether it can have an answer while the ground from x -1 to 65 is not here. A wall stands at -20. */
  const asks: Readonly<Record<string, readonly [ask: Effect.Effect<unknown, never, any>, answers: boolean]>> = {
    "a ray that hits before it": [Body3D.raycast({ x: -40, y: 30, z: 16 }, along, 200), true],
    "a ray that ends before it": [Body3D.raycast({ x: -10, y: 30, z: 16 }, along, 8), true],
    "a ray through it": [Body3D.raycast({ x: 16, y: 50, z: 16 }, down, 99), false],
    "a ray that comes to it and hits nothing": [Body3D.raycast({ x: -10, y: 30, z: 16 }, along, 200), false],
    "a cast that hits before it": [Body3D.castShape(unit, { x: -40, y: 30, z: 16 }, along, 200), true],
    "a cast that touches it with its side": [Body3D.castShape(unit, { x: -1.3, y: 90, z: 16 }, down, 200), false],
    "an overlap beside it": [Body3D.overlap(unit, { x: -30, y: 0, z: 16 }), true],
    "an overlap in it": [Body3D.overlap(unit, { x: 16, y: 90, z: 16 }), false],
    "a point beside it": [Body3D.point({ x: -30, y: 0, z: 16 }), true],
    "a point in it": [Body3D.point({ x: 16, y: 90, z: 16 }), false],
    "Land.at beside it": [Land.at(-2, 16), true],
    "Land.at in it": [Land.at(-0.5, 16), false],
    "Land.change beside it": [Land.change({ x: -30, z: 16, radius: 5 }, same), true],
    "Land.change over its border": [Land.change({ x: -5, z: 16, radius: 5 }, same), false],
    // A rule cannot answer for what its types do not show.
    "a ray through it, by a rule that goes on": [Effect.exit(Body3D.raycast({ x: 16, y: 50, z: 16 }, down, 99)), false],
    "an overlap in it, by a rule that goes on": [Effect.ignoreCause(Body3D.overlap(unit, { x: 16, y: 90, z: 16 })), false],
    "Land.at in it, by a rule that goes on": [Effect.catchCause(Land.at(-0.5, 16), () => Effect.void), false],
    "Land.change over its border, by a rule that goes on": [Effect.exit(Land.change({ x: -5, z: 16, radius: 5 }, same)), false],
    "Land.at in it, by a rule that leaves it out": [Known.wait(Land.at(-0.5, 16)), true]
  }
  class Ask extends Node.Service<Ask>()("Ask", {
    make: ({ ask }: { readonly ask: string }) => Effect.gen(function*() {
      const last = yield* Node.state(0)
      yield* Node.process(Effect.andThen(asks[ask]![0], Effect.flatMap(Node.tick, last.set)))
      return { ask, last: last.get }
    })
  }) {}
  const rough = Land.make({ width: 1024, depth: 64, height: (x, z) => Noise.simplex(3, { size: 40, octaves: 2 }, x, z) })
  /** A crater that no rule of a page sees coming, with so much in it that its tiles take a while. */
  const blast = (x: number, radius: number) => Land.change({ x, z: 0, radius }, (now, at) => now === undefined ? now : now - 4 - Noise.simplex(5, { size: 3, octaves: 2 }, at.x, at.z))
  class Solid extends Node.Service<Solid>()("Solid", { make: ({ body, at }: { readonly body: Body.Definition; readonly at: Body.Initial }) => Body3D.make(body, at) }) {}
  class Eyes extends Node.Service<Eyes>()("Eyes", { make: () => Effect.asVoid(Node3D.place({ x: -300, y: 0, z: 0 })) }) {}
  class Pit extends Node.Service<Pit>()("Pit", {
    make: () => Effect.gen(function*() {
      yield* Land.add("Land", rough)
      yield* Solid.add("Wall", { body: Body.fixed({ shape: Shape.box(1, 100, 100) }), at: { x: -20, y: 0, z: 0 } })
      const ball = yield* Solid.add("Ball", { body: Body.dynamic({ shape: unit }), at: { x: 16, y: 3, z: 16 } })
      const group = yield* Node.group("Asks", Ask)
      yield* Effect.forEach(Object.keys(asks), ask => group.spawn({ ask }))
      // The player stands far away, so what is near them comes first.
      yield* Player.each("Eyes", Eyes)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        if ((yield* Node.tick) !== 200) return
        for (const x of [-400, -300, -200]) yield* blast(x, 40)
        yield* blast(32, 30)
      }))
      return { ball: ball.pose.get, asks: Effect.flatMap(group.all, all => Effect.all(all.map(({ ask, last }) => Effect.map(last, tick => [ask, tick] as const)))) }
    })
  }) {}

  it.effect("holds bodies and rules there, and none beside it, until the room says what there is", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), match = hosted(Node.simulation(Pit, { authority: "server" }), services, ["0"], {}, () => ({}))
    const page = match.page(["0"], { rate: 40_000, trip: 0.1 }), fell: number[] = []
    let waited = 0
    for (let tick = 1; tick <= 420; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      page.ahead(8)
      const { sure, view } = page.showing.eye(["0"])! as { sure: any; view: any }, { head, tick: known } = page.showing
      const waits = !sure.read(() => Land.here(16, 16)), ahead = view.read((root: any) => root.ball), told = sure.read((root: any) => root.ball)
      expect(told).toEqual(page.may.read((root: any) => root.ball))
      if (known < 100) continue
      if (known < 200) expect(waits).toBe(false)
      // Some of what is asked goes on to ground that comes later than that.
      const clear = sure.tree.missing.length === 0
      for (const [ask, last] of view.read((root: any) => root.asks)) {
        if (asks[ask]![1] || waits || clear) expect(last, `${ask} in tick ${known}`).toBe(waits && !asks[ask]![1] ? known : head)
      }
      if (!waits) continue
      waited++
      fell.push(told.y)
      // The one there stands where the room says it is. What everybody sees is the ground that there was before.
      expect(ahead).toEqual(told)
      const { height } = Land.placeAt(rough, 40, 16) as Land.Ground
      for (const one of [sure, view]) {
        expect(one.read(() => Land.at(40, 16)).height).toBe(height)
        expect(Option.getOrThrow(one.read(() => Body3D.raycast({ x: 40, y: 50, z: 16 }, down, 99)) as Option.Option<Body3D.Hit>).point.y).toBeCloseTo(height, 2)
      }
    }
    expect(waited).toBeGreaterThan(10)
    // In the room it was falling all that time.
    expect(fell[0]! - fell.at(-1)!).toBeGreaterThan(1)
    const { sure } = page.showing.eye(["0"])!
    expect(sure.read(() => Land.here(16, 16))).toBe(true)
    expect(page.differs()).toBeUndefined()
  })))

  it.effect("does not say what a body touches there, unless it is what the room says later", () => run(Effect.gen(function*() {
    const said = { tick: 0, touches: false }
    class Ball extends Node.Service<Ball>()("Ball", {
      make: () => Effect.gen(function*() {
        const body = yield* Body3D.make(Body.dynamic({ shape: unit }), { x: 16, y: 0.5, z: 16 }), last = yield* Node.state(said)
        yield* Node.process(Effect.gen(function*() {
          const touches = (yield* body.touching).length > 0
          yield* last.set({ tick: yield* Node.tick, touches })
        }))
        return { last: last.get }
      })
    }) {}
    class Hole extends Node.Service<Hole>()("Hole", {
      make: () => Effect.gen(function*() {
        yield* Land.add("Land", Land.make({ width: 1024, depth: 64, height: () => 0 }))
        const ball = yield* Ball.add("Ball")
        yield* Player.each("Eyes", Eyes)
        yield* Node.process(Effect.gen(function*() {
          yield* Random.next
          if ((yield* Node.tick) !== 100) return
          for (const x of [-400, -300, -200]) yield* blast(x, 40)
          yield* blast(32, 30)
        }))
        return ball
      })
    }) {}
    const match = hosted(Node.simulation(Hole, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({}))
    const page = match.page(["0"], { rate: 40_000, trip: 0.1 }), last = (view: any): typeof said => view.read((root: any) => root.last)
    const room = new Map<number, boolean>(), claims: (typeof said & { readonly waits: boolean })[] = []
    let waited = 0
    for (let tick = 1; tick <= 400; tick++) {
      match.tick()
      room.set(tick, last(match.state.game).touches)
      page.take()
      if (!page.showing.any) continue
      page.ahead(8)
      const { sure, view } = page.showing.eye(["0"])! as { sure: any; view: any }, claim = last(view), waits = !sure.read(() => Land.here(16, 16))
      if (waits) waited++
      if (claim.tick > page.showing.tick) claims.push({ ...claim, waits })
    }
    const wrong = claims.filter(({ tick, touches, waits }) => waits && room.has(tick) && room.get(tick) !== touches)
    expect(new Set(wrong.map(({ tick, touches }) => `${touches ? "touches" : "is free"} in tick ${tick}`))).toEqual(new Set())
    expect(waited).toBeGreaterThan(10)
    // It fell in that time, and the page says what it touches before and after it.
    expect([...new Set(room.values())]).toHaveLength(2)
    expect(claims.filter(({ waits }) => !waits).length).toBeGreaterThan(100)
  })))

  it.effect("lets go of nothing that lies there when it comes", () => run(Effect.gen(function*() {
    class Ball extends Node.Service<Ball>()("Ball", {
      make: () => Effect.gen(function*() {
        const body = yield* Body3D.make(Body.dynamic({ shape: unit }), { x: 16, y: 0.5, z: 16 }), left = yield* Node.state(0)
        yield* Node.connect(body.exited, () => left.update(n => n + 1))
        return { left: left.get, touches: Effect.map(body.touching, all => all.length) }
      })
    }) {}
    class Plain extends Node.Service<Plain>()("Plain", {
      make: () => Effect.gen(function*() {
        yield* Land.add("Land", Land.make({ width: 1024, depth: 64, height: () => 0 }))
        const ball = yield* Ball.add("Ball")
        yield* Player.each("Eyes", Eyes)
        yield* Node.process(Effect.gen(function*() {
          yield* Random.next
          if ((yield* Node.tick) !== 100) return
          for (const x of [-400, -300, -200]) yield* blast(x, 40)
          // It is in the tile below the ball, and not below the ball itself.
          yield* blast(40, 20)
        }))
        return ball
      })
    }) {}
    const match = hosted(Node.simulation(Plain, { authority: "server" }), yield* Effect.context<never>(), ["0"], {}, () => ({}))
    const page = match.page(["0"], { rate: 40_000, trip: 0.1 }), left = (view: any): number => view.read((root: any) => root.left), seen = new Set<string>()
    for (let tick = 1; tick <= 400; tick++) {
      match.tick()
      page.take()
      if (!page.showing.any) continue
      page.ahead(8)
      const { sure, view } = page.showing.eye(["0"])!
      seen.add(`${left(sure)} then ${left(view)}, ${sure.read(() => Land.here(16, 16)) ? "here" : "late"}`)
    }
    expect([...seen]).toEqual(["0 then 0, here", "0 then 0, late"])
    expect(left(match.state.game)).toBe(0)
  })))

  it.effect("gets it also when it makes the same ground elsewhere, and its room does not", () => run(Effect.gen(function*() {
    // All tiles are alike, so one that somebody digs is the same wherever it is.
    const dent: Land.Height = (_, { distance }) => distance / 7 - 1
    for (const press of [50, 60, 70]) {
      class Field extends Node.Service<Field>()("Field", {
        make: () => Effect.gen(function*() {
          const jammed = yield* Node.state(false), land = yield* Land.add("Land", Land.make({ width: 256, depth: 64, height: () => 0 }))
          yield* Player.each("Eyes", Eyes)
          yield* Node.connect(Player.anyone.pressed(Move.Dig), () => Effect.flatMap(jammed.get, jammed => jammed ? Effect.void : Land.change({ x: -112, z: 0, radius: 7 }, dent)))
          yield* Node.process(Effect.gen(function*() {
            yield* Random.next
            const tick = yield* Node.tick
            // The page hears of it too late.
            if (tick === press - 1) yield* jammed.set(true)
            if (tick !== 30) return
            // There is much that is nearer, and goes first.
            yield* Land.change({ x: 0, z: 0, radius: 90 }, (_, { x, z }) => Noise.simplex(7, { size: 2, octaves: 4 }, x, z) * 9)
            yield* Land.change({ x: 112, z: 0, radius: 7 }, dent)
          }))
          return { land }
        })
      }) {}
      const match = hosted(Node.simulation(Field, { input: [Move], authority: "server" }), yield* Effect.context<never>(), ["0"], {}, tick => ({ [Move.Dig.id]: tick === press }))
      const page = match.page(["0"], { rate: 20_000, trip: 0.1 })
      let guessed = false
      for (let tick = 1; tick <= 900; tick++) {
        match.tick()
        page.take()
        if (!page.showing.any) continue
        page.ahead(8)
        guessed ||= page.showing.head >= press && landIn(page.showing.eye(["0"])!.view).name !== landIn(page.showing.eye(["0"])!.sure).name
      }
      const { sure } = page.showing.eye(["0"])!
      expect([guessed, sure.read(() => Land.here(112, 0)), page.differs()]).toEqual([true, true, undefined])
    }
  })), 20_000)
})
