/** Craters in a game with secrets: each page has the ground that its players may know, and nothing says that there is more. */
import { Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Node3D, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { hosted } from "../../arcadekit/test/hosted.ts"
import { differing, partsOf, squareOf } from "../../arcadekit/dist/land/value.js"
import { Jolt3D } from "@arcadekit/jolt/3d"

const Move = Input.actions("Move", { X: Input.axis({ steps: 10 }), Dig: Input.button() })
const wide = Land.make({ width: 1024, depth: 64, height: x => x / 64 })
const bowl = (depth: number): Land.Height => (now, { distance }) => now === undefined ? now : now - depth * (1 - distance / 7)

/** What the match digs in a tick, whatever the players do. No page can say where, because the room draws a number first. */
type Craters = Readonly<Record<number, readonly (Land.Circle & { readonly depth?: number })[]>>
/** Players walk along x, each on a line of their own and so far apart, and dig 10 m ahead of them. */
function battle(craters: Craters, range: number | undefined, apart = 300) {
  class Walker extends Node.Service<Walker>()("Walker", {
    make: () => Effect.gen(function*() {
      const { slot } = yield* Player.Me, at = yield* Node3D.place({ x: slot * apart - 400, y: 0, z: slot * 4 })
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
      const land = yield* range === undefined ? Land.add("Land", wide) : Land.add("Land", wide, { known: Land.near(range) })
      const walkers = yield* Player.each("Walkers", Walker)
      yield* Node.process(Effect.gen(function*() {
        yield* Random.next
        for (const { depth = 2, ...circle } of craters[yield* Node.tick] ?? []) yield* Land.change(circle, bowl(depth))
      }))
      return { land: land.now, walkers: walkers.all }
    })
  }) {}
  return Node.simulation(Front, { input: [Move], secrets: true })
}
type Match = ReturnType<typeof hosted>
type Page = ReturnType<Match["page"]>
const landIn = (view: any): Land.Land => view.read((root: any) => root.land)
const poses = (view: any): readonly { readonly x: number; readonly y: number }[] => view.read((root: any) => Effect.flatMap(root.walkers, (all: any) => Effect.all(all.map(({ at }: any) => at))))
/** The tiles in which the page has another ground than it may know, and that are in no area that waits. */
const wrong = (page: Page) => {
  const { sure } = page.showing.eye(page.ids)!, here = landIn(sure), { grid } = partsOf(here)
  return differing(here, landIn(page.may)).filter(tile => {
    const { min } = squareOf(grid, tile)
    return sure.read(() => Land.here(min.x, min.z))
  })
}
const run = <A>(effect: Effect.Effect<A, unknown, any>) => effect.pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<A>

describe("a crater that a player cannot see", () => {
  it.effect("shows in nothing before they are near, and then the ground is right", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), range = 60
    // The first player comes near the crater at x 0, and goes away again while it is dug once more.
    const play = (tick: number) => ({ [Move.X.id]: tick < 230 || tick > 330 ? 1 : -1 })
    const hidden: Craters = { 20: [{ x: 0, z: 0, radius: 7 }], 40: [{ x: 440, z: 0, radius: 7 }], 320: [{ x: 3, z: 2, radius: 7 }] }
    const [match, plain] = [battle(hidden, range), battle({}, range)].map(game => hosted(game, services, ["0"], {}, play)) as [Match, Match]
    const page = match.page(["0"]), other = plain.page(["0"]), depths: number[] = []
    let near = false, equal = 0
    for (let tick = 1; tick <= 420; tick++) {
      match.tick()
      plain.tick()
      const packet = page.take(), same = other.take()
      const { x, y } = poses(match.state.game)[0]!
      near ||= Math.max(-32 - x, 0) <= range
      if (!near) {
        expect(packet).toEqual(same)
        expect(page.parts.at(-1)).toBe(other.parts.at(-1))
        equal++
      }
      page.ahead(4)
      expect(wrong(page)).toEqual([])
      expect(page.differs()).toBeUndefined()
      if (Math.abs(x) < 1) depths.push(Math.round((x / 64 - y) * 10) / 10)
    }
    expect(equal).toBeGreaterThan(100)
    // There and back, and then once more after it was dug deeper out of sight.
    expect(depths).toEqual([2, 2, 3])
  })))
})

describe("what a page knows of the ground", () => {
  it.effect("is what its players may know, or waits, on a slow line too", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), ids = ["0", "1", "2"]
    let seed = 1
    const draw = () => (seed = seed * 48271 % 2147483647) / 2147483647
    const crater = () => ({ x: draw() * 1000 - 500, z: draw() * 60 - 30, radius: 7 })
    // One every few ticks, and now and then more than the line can bring at once.
    const craters = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i * 5 + 3, Array.from({ length: i % 20 === 10 ? 80 : 1 }, crater)]))
    const match = hosted(battle(craters, 90), services, ids, {}, (tick, id) => ({
      [Move.X.id]: Math.floor(tick / 80 + Number(id)) % 2 === 0 ? 1 : -1, [Move.Dig.id]: tick % 40 === Number(id) * 7
    }))
    const line = { rate: 30_000, trip: 0.1 }, pages = [match.page(["0"], line), match.page(["1"]), match.page(["2"], line), match.page(["0", "1"], line)]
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
    expect(waits).toBeGreaterThan(5)
    expect(known).toBeGreaterThan(waits)
  })))

  it.effect("is their own for each player of a page, and comes once", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), craters = { 30: [{ x: -340, z: 0, radius: 7 }], 60: [{ x: -272, z: 0, radius: 7 }] }
    const match = hosted(battle(craters, 80, 60), services, ["0", "1"], {}, () => ({}))
    const pages = [["0"], ["1"], ["0", "1"]].map(ids => match.page(ids))
    const dug = (ids: readonly string[], x: number) => {
      const place = Land.placeAt(landIn(pages[2]!.showing.eye(ids)!.sure), x, 0)
      return place._tag === "Ground" && place.height < x / 64 - 1
    }
    for (let tick = 0; tick < 90; tick++) {
      match.tick()
      for (const page of pages) page.take()
    }
    // The one at -400 is not near the second crater, and the one at -340 is near both. Together they know what each of them does.
    expect([["0"], ["1"], ["0", "1"]].map(ids => [dug(ids, -340), dug(ids, -272)])).toEqual([[true, false], [true, true], [true, false]])
    const [one, other, both] = pages.map(({ parts }) => parts.reduce((sum, size) => sum + size, 0))
    expect(one).toBeGreaterThan(300)
    expect(other).toBeGreaterThan(one!)
    expect(both).toBe(other)
  })))

  it.effect("takes no bytes for a crater that it saw coming, and is not corrected", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), dug = (tick: number) => ({ [Move.X.id]: 0.1, [Move.Dig.id]: tick === 30 || tick === 45 })
    // Nobody saw the last crater coming, and it is on a tile that the page digs in too.
    const match = hosted(battle({ 90: [{ x: -384, z: 0, radius: 7 }] }, 90), services, ["0"], {}, dug)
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

  it.effect("comes with the nearest first after 500 craters, and only once", () => run(Effect.gen(function*() {
    const services = yield* Effect.context<never>(), ids = ["0"]
    const craters = { 1: Array.from({ length: 500 }, (_, i) => ({ x: (i * 37) % 1000 - 500, z: (i * 13) % 60 - 30, radius: 7, depth: 0.5 })) }
    const match = hosted(battle(craters, undefined), services, ids, {}, () => ({ [Move.X.id]: 0.1 })), line = { rate: 125_000, trip: 0.1 }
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
