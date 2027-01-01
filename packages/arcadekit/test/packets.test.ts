/** A room of a game with `authority: "server"` that is large or has slow links: it runs each tick once, and can tell its pages less often. */
import { runInNewContext } from "node:vm"
import { setFlagsFromString } from "node:v8"
import { Context, Effect, Exit, Fiber, Latch, type Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Node, Player } from "arcadekit"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { compiledOf } from "../dist/internal/kernel/game.js"
import { greeting } from "../dist/internal/kernel/wire.js"
import { attend } from "../dist/server/attend.js"
import { hosted } from "./hosted.ts"

const Go = Input.actions("Go", { Walk: Input.axis({ steps: 10 }), Wave: Input.button() })
const None = Context.empty() as Context.Context<never>
/** How often the rules of a hero ran in the room. */
let ran = 0
class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, x = yield* Node.state(0), waves = yield* Node.state(0), waved = yield* Node.signal<string>()
    yield* Node.process(Effect.flatMap(Input.read(Go), ({ Walk }) => x.update(at => at + Walk)))
    yield* Node.process(Known.server(Effect.sync(() => { ran++ })))
    yield* Node.connect(Input.pressed(Go.Wave), () => Effect.andThen(waves.update(n => n + 1), waved.emit(id)))
    return { id, x: x.get, waves: waves.get }
  })
}) {}
class Root extends Node.Service<Root>()("Root", {
  make: Effect.map(Player.each("Heroes", Hero), heroes => ({
    heroes: Effect.flatMap(heroes.all, Effect.forEach(({ id, x, waves }) => Effect.map(Effect.all([x, waves]), ([x, waves]) => ({ id, x, waves })))),
    tick: Node.tick
  }))
}) {}
const Heroes = Node.simulation(Root, { input: [Go], authority: "server", shares: [Go], players: 32 })
class Plain extends Node.Service<Plain>()("Plain", { make: Effect.void }) {}
const Open = Node.simulation(Plain)
const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
const frame = (walk: number, wave = false): Input.Frame => ({ actions: { [Go.Walk.id]: walk, [Go.Wave.id]: { held: wave, pressed: wave } }, groups: [] })

interface How {
  readonly plays?: boolean
  /** How many beats later each of its frames gets to the room. */
  readonly up?: () => number
  /** What a packet of the room waits for. */
  readonly gate?: Effect.Effect<void>
}
/** A room, and pages at the end of slow links. */
const meeting = (options: Partial<Room.Options<never, never>>) => Effect.gen(function*() {
  const room = yield* Room.open(Heroes, { name: "heroes", seed: 5, ...options }), on: { readonly at: number; readonly send: Effect.Effect<unknown> }[] = []
  let beat = 0
  /** What is sent gets there so many beats later. */
  const slow = (link: Transport.Connection, late: () => number, sent?: (packet: Transport.Packet) => void): Transport.Connection => ({
    ...link, send: packet => Effect.sync(() => {
      sent?.(packet)
      on.push({ at: beat + late(), send: Effect.ignore(link.send(packet)) })
    })
  })
  const deliver = Effect.gen(function*() {
    for (const one of on.filter(({ at }) => at <= beat)) {
      on.splice(on.indexOf(one), 1)
      yield* one.send
    }
    yield* settle
  })
  /** The beats in which each link was told something of the match. */
  const told: number[][] = []
  const enter = (late: number, { plays = true, up = () => late, gate = Effect.void }: How = {}) => Effect.gen(function*() {
    const [here, there] = yield* Transport.pair({ capacity: 512 }), beats: number[] = []
    told.push(beats)
    const way = slow(there, () => late, packet => { if (typeof packet !== "string") beats.push(beat) })
    const down: Transport.Connection = { ...way, send: packet => Effect.andThen(gate, Effect.suspend(() => way.send(packet))) }
    yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(down), caller => room.admit(caller, { wait: true, players: 1 }))))
    yield* here.send(greeting({
      room: "heroes", game: Heroes.name, rules: compiledOf(Heroes).version, props: {}, pass: null, seats: plays ? [0] : []
    } as never))
    return yield* Effect.forkScoped(attend(Heroes, slow(here, up), None, { match: "heroes" }))
  })
  type Page = Effect.Success<ReturnType<typeof attend>>
  /** One beat, in which a page can also run no tick, or several of them. */
  const step = (pages: readonly Page[], does: (which: number, beat: number) => Input.Frame, times = (_which: number, _beat: number) => 1, stands = false) => Effect.gen(function*() {
    beat++
    yield* deliver
    for (const [which, page] of pages.entries()) for (let i = times(which, beat); i > 0; i--) yield* page.advance([does(which, beat)])
    yield* settle
    if (!stands) yield* room.advance
    yield* settle
  })
  /** Let the pages come in, and find out how far they have to be ahead. */
  const open = (coming: readonly Fiber.Fiber<Page, unknown>[]) => Effect.gen(function*() {
    for (let i = 0; i < 30; i++) yield* step([], () => frame(0))
    const pages = yield* Effect.forEach(coming, one => Fiber.join(one))
    for (let i = 0; i < 30; i++) yield* step(pages, () => frame(0))
    return pages
  })
  return { room, told, enter, step, open, get beat() { return beat } }
}) as Effect.Effect<any, never, Scope.Scope> as Effect.Effect<{
  readonly room: Room.Room<never, never, any>
  readonly told: readonly (readonly number[])[]
  readonly enter: (late: number, how?: How) => Effect.Effect<Fiber.Fiber<Attending, unknown>, never, Scope.Scope>
  readonly step: (pages: readonly Attending[], does: (which: number, beat: number) => Input.Frame, times?: (which: number, beat: number) => number, stands?: boolean) => Effect.Effect<void, unknown>
  readonly open: (coming: readonly Fiber.Fiber<Attending, unknown>[]) => Effect.Effect<readonly Attending[], unknown>
  readonly beat: number
}, never, Scope.Scope>
type Attending = Effect.Success<ReturnType<typeof attend>>
const heroes = (view: { read: (what: (root: any) => any) => any }): readonly { readonly id: string; readonly x: number; readonly waves: number }[] =>
  view.read(root => root.heroes)

describe("a room that sends fewer packets than it has ticks", () => {
  it.effect("tells each page as often as it says, some in each beat, and whoever only watches in every tick", () => Effect.gen(function*() {
    const at = yield* meeting({ packets: 20 })
    const coming = yield* Effect.forEach(Array.from({ length: 12 }, (_, i) => i), () => at.enter(0)), watching = yield* at.enter(0, { plays: false })
    const pages = yield* at.open([...coming, watching]), from = at.beat
    for (let i = 0; i < 60; i++) yield* at.step(pages, () => frame(0.1))
    const since = at.told.map(beats => beats.filter(beat => beat > from))
    for (const beats of since.slice(0, 12)) expect(beats).toHaveLength(20)
    expect(since[12]).toHaveLength(60)
    const each = Array.from({ length: 60 }, (_, i) => since.slice(0, 12).filter(beats => beats.includes(from + i + 1)).length)
    expect(Math.min(...each)).toBeGreaterThanOrEqual(2)
    expect(Math.max(...each)).toBeLessThanOrEqual(6)
  }).pipe(Effect.scoped))

  it.effect("spreads a rate that is no part of the ticks evenly", () => Effect.gen(function*() {
    const at = yield* meeting({ packets: 25 }), pages = yield* at.open([yield* at.enter(0)]), from = at.beat
    for (let i = 0; i < 120; i++) yield* at.step(pages, () => frame(0.1))
    const beats = at.told[0]!.filter(beat => beat > from), gaps = beats.slice(1).map((beat, i) => beat - beats[i]!)
    expect(beats).toHaveLength(50)
    expect([...new Set(gaps)].sort()).toEqual([2, 3])
  }).pipe(Effect.scoped))

  it.effect.each([[60, 0], [60, 4], [20, 0], [20, 4], [10, 0], [10, 3], [7, 2]] as const)(
    "keeps a page even and right about its player and others, with %i packets a second and %i beats of way", ([packets, late]) => Effect.gen(function*() {
      const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(late), yield* at.enter(late)])
      const heads: number[] = [], sent: number[] = []
      let before: ReturnType<Attending["progress"]> | undefined
      for (let i = 0; i < 300; i++) {
        yield* at.step(pages, which => frame(which === 0 ? 1 : -1))
        if (i === 180) before = pages[0]!.progress()
        if (i < 180) continue
        const { tick, all } = pages[0]!.beat(), { tick: room } = { tick: (yield* at.room.read(root => root.tick)) as number }
        heads.push(tick)
        sent.push(tick - room)
        const [own, other] = heroes(all[0]!.view)
        // It shows what the room will have at that tick: both walk a step in each.
        const ago = tick - room, real = (yield* at.room.read(root => root.heroes)) as ReturnType<typeof heroes>
        expect(own!.x).toBeCloseTo(real[0]!.x + ago, 9)
        expect(other!.x).toBeCloseTo(real[1]!.x - ago, 9)
      }
      // One tick in each beat, never two and never none.
      expect(heads.slice(1).map((tick, i) => tick - heads[i]!)).toEqual(heads.slice(1).map(() => 1))
      expect(pages[0]!.progress().mispredicted).toBe(before!.mispredicted)
      // It is ahead by the way there and a little more. Few packets measure that way less finely, which costs one tick at most.
      expect(Math.min(...sent)).toBeGreaterThanOrEqual(late)
      expect(Math.max(...sent)).toBeLessThanOrEqual(late + (packets < 20 ? 4 : 3))
    }).pipe(Effect.scoped))

  it.effect("still lets go of what a hidden page held after half a second", () => Effect.gen(function*() {
    const at = yield* meeting({ packets: 10 }), [page] = yield* at.open([yield* at.enter(0)])
    for (let i = 0; i < 60; i++) yield* at.step([page!], () => frame(1))
    const x = () => Effect.map(at.room.read(root => root.heroes) as Effect.Effect<ReturnType<typeof heroes>>, ([hero]) => hero!.x), before = yield* x()
    for (let i = 0; i < 45; i++) yield* at.step([], () => frame(0))
    const stopped = yield* x()
    expect(stopped - before).toBeGreaterThan(20)
    for (let i = 0; i < 30; i++) yield* at.step([], () => frame(0))
    expect(yield* x()).toBe(stopped)
  }).pipe(Effect.scoped))

  // A page that draws 24 times a second runs three ticks in one go, then two.
  it.effect.each([[15, [4, 0, 0, 0]], [20, [3, 0, 0]], [24, [3, 0, 2, 0, 0]]] as const)("keeps a page even that draws %i times a second", ([, ticks]) =>
    Effect.forEach([50, 25, 20, 12], packets => Effect.gen(function*() {
      const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(2), yield* at.enter(4)]), uneven: string[] = []
      const heads = pages.map(() => 0), run = (which: number, beat: number) => ticks[(beat + which) % ticks.length]!
      for (let i = 0; i < 360; i++) {
        yield* at.step(pages, () => frame(1), run)
        for (const [which, page] of pages.entries()) {
          const { tick } = page.beat()
          if (i > 240 && tick !== heads[which]! + run(which, at.beat)) uneven.push(`page ${which} ran ${tick - heads[which]!} ticks in beat ${i}`)
          heads[which] = tick
        }
      }
      expect(uneven, `${packets} packets a second`).toEqual([])
    }).pipe(Effect.scoped), { discard: true }))

  it.effect("is no further ahead than it has to be soon after the room lost time", () => Effect.forEach([20, 5], packets => Effect.gen(function*() {
    const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(2)])
    const ahead = Effect.map(at.room.read(root => root.tick) as Effect.Effect<number>, tick => pages[0]!.beat().tick - tick)
    const some = (beats: number, stands = false) => Effect.forEach(Array.from({ length: beats }), () => Effect.andThen(at.step(pages, () => frame(1), undefined, stands), ahead))
    yield* some(200)
    // It goes on by itself for as long as there may be a packet on its way, and a little more.
    expect(Math.max(...yield* some(40, true)), `${packets} packets a second`).toBeLessThanOrEqual(60 / packets + 8)
    // How long a packet was on its way counts for two seconds.
    yield* some(130)
    expect(Math.max(...yield* some(60)), `${packets} packets a second`).toBeLessThanOrEqual(2 + (packets < 20 ? 4 : 3))
  }).pipe(Effect.scoped), { discard: true }))

  it.effect("goes on with what a player holds after the link was stuck for long", () => Effect.forEach([60, 20, 10, 1], packets => Effect.gen(function*() {
    const gate = yield* Latch.make(true), at = yield* meeting({ packets })
    const pages = yield* at.open([yield* at.enter(0, { gate: gate.await }), yield* at.enter(0)])
    const now = Effect.map(at.room.read((root: any) => Effect.all([root.tick, root.heroes]) as Effect.Effect<any>) as Effect.Effect<[number, { readonly x: number }[]]>, ([tick, [own]]) => tick - own!.x)
    for (let i = 0; i < 120; i++) yield* at.step(pages, () => frame(1))
    const before = yield* now
    yield* Latch.close(gate)
    for (let i = 0; i < 50; i++) yield* at.step(pages, () => frame(1))
    yield* Latch.open(gate)
    for (let i = 0; i < 150; i++) yield* at.step(pages, () => frame(1))
    expect(yield* now, `${packets} packets a second`).toBe(before)
  }).pipe(Effect.scoped), { discard: true }))

  it.effect("keeps two waves apart while the room stands still", () => Effect.forEach([60, 20], packets => Effect.gen(function*() {
    const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(0)])
    for (let i = 0; i < 60; i++) yield* at.step(pages, () => frame(0, i === 20 || i === 50), () => 1, true)
    for (let i = 0; i < 60; i++) yield* at.step(pages, () => frame(0))
    const [own] = yield* at.room.read((root: any) => root.heroes as Effect.Effect<readonly { readonly waves: number }[]>)
    expect(own!.waves, `${packets} packets a second`).toBe(2)
  }).pipe(Effect.scoped), { discard: true }))

  it.effect.each([[20, 0], [10, 0], [10, 3], [5, 0], [5, 3]] as const)("loses no wave when the room keeps standing still, with %i packets a second and %i beats of way", ([packets, late]) => Effect.gen(function*() {
    const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(late)])
    // It stands still for a quarter of a second in each second.
    for (let i = 0; i < 1200; i++) yield* at.step(pages, () => frame(0, i % 6 === 0), () => 1, i % 60 < 15)
    for (let i = 0; i < 120; i++) yield* at.step(pages, () => frame(0))
    const [own] = yield* at.room.read((root: any) => root.heroes as Effect.Effect<readonly { readonly waves: number }[]>)
    expect(own!.waves).toBe(200)
  }).pipe(Effect.scoped))

  it.effect("tells somebody who takes a seat or gets up all that was said meanwhile", () => Effect.forEach([60, 20, 5], packets => Effect.gen(function*() {
    const at = yield* meeting({ packets }), pages = yield* at.open([yield* at.enter(0), yield* at.enter(0, { plays: false })])
    const waves = Effect.map(at.room.read(root => root.heroes) as Effect.Effect<{ readonly waves: number }[]>, ([own]) => own!.waves)
    const heard = [0, 0], before = yield* waves
    for (let i = 0; i < 160; i++) {
      if (i === 40) pages[1]!.play([0])
      if (i === 87) pages[1]!.play([])
      yield* at.step(pages, which => frame(0, which === 0 && i < 130))
      if (i === 60 || i === 120) expect(pages[1]!.mine).toHaveLength(i === 60 ? 1 : 0)
      for (const [which, page] of pages.entries()) {
        const { all, of } = page.beat()
        heard[which]! += all[0]!.echoes.length
        // Somebody waves in every tick, and still they soon see what only they may know.
        if (which === 1 && i === 60) expect(of("1"), `${packets} packets a second`).toBeDefined()
      }
    }
    const said = (yield* waves) - before
    expect(said).toBeGreaterThan(100)
    expect(heard, `${packets} packets a second`).toEqual([said, said])
  }).pipe(Effect.scoped), { discard: true }))

  it.effect("tells a link that was slow in its turn as soon as that takes something, with all that was said", () => Effect.gen(function*() {
    const gate = yield* Latch.make(true), at = yield* meeting({ packets: 4 })
    const pages = yield* at.open([yield* at.enter(0), yield* at.enter(0, { gate: gate.await })]), heard: unknown[] = []
    const step = (wave = false) => Effect.gen(function*() {
      yield* at.step(pages, which => frame(0, wave && which === 0))
      heard.push(...pages[1]!.beat().all[0]!.echoes.map(({ value }) => value))
    })
    yield* Latch.close(gate)
    // Its turn comes every 15 beats. The last one is over when the link takes something again, and the next one is far away.
    for (let i = 0; i < 44; i++) yield* step(i === 18 || i === 24 || i === 30)
    expect(heard).toEqual([])
    yield* Latch.open(gate)
    for (let i = 0; i < 3; i++) yield* step()
    expect(heard).toEqual(["0", "0", "0"])
  }).pipe(Effect.scoped))

  it.effect("takes a number of packets that is one, in a game that has any to leave out", () => Effect.gen(function*() {
    for (const packets of [0, -1, NaN, Infinity]) {
      expect(String(yield* Effect.flip(Effect.sandbox(Room.open(Heroes, { name: "heroes", packets }))))).toMatch(/packets/)
    }
    expect(String(yield* Effect.flip(Effect.sandbox(Room.open(Open, { name: "heroes", packets: 20 }))))).toMatch(/authority: "server"/)
    // More than there are ticks is one for each.
    const at = yield* meeting({ packets: 500 }), pages = yield* at.open([yield* at.enter(0)]), from = at.beat
    for (let i = 0; i < 20; i++) yield* at.step(pages, () => frame(0))
    expect(at.told[0]!.filter(beat => beat > from)).toHaveLength(20)
  }).pipe(Effect.scoped))
})

describe("a room of a game with server authority, when frames come late", () => {
  it.effect("runs each tick once, holds nobody up for one of them, and loses no press", () => Effect.gen(function*() {
    const ways = [0, 0, 4, 0, 20, 0, 12, 14, 15]
    let n = 0
    // A page is ahead by twelve ticks at most, so some of its frames come after their tick has run, and some while the room waits.
    const at = yield* meeting({}), pages = yield* at.open([yield* at.enter(0), yield* at.enter(0, { up: () => ways[n++ % ways.length]! })])
    for (let i = 0; i < 60; i++) yield* at.step(pages, () => frame(0))
    const ticks: number[] = [], tick = at.room.read(root => root.tick) as Effect.Effect<number>
    const from = yield* tick
    ran = 0
    for (let i = 0; i < 100; i++) {
      yield* at.step(pages, (which, beat) => frame(which === 1 ? beat % 3 - 1 : 0, which === 1 && beat % 10 === 0))
      ticks.push(yield* tick)
    }
    // None is so late that a press comes to the tick of another one, which would make one of the two. The last one is on its way for 20 beats.
    for (let i = 0; i < 30; i++) yield* at.step(pages, () => frame(0))
    // There are two heroes.
    expect(ran).toBe(((yield* tick) - from) * 2)
    expect(Math.max(...ticks.slice(1).map((tick, i) => tick - ticks[i]!))).toBeLessThanOrEqual(2)
    expect(at.beat - (yield* tick)).toBeLessThanOrEqual(3)
    expect(((yield* at.room.read(root => root.heroes)) as ReturnType<typeof heroes>)[1]!.waves).toBe(10)
  }).pipe(Effect.scoped))
})

describe("what a room keeps of a match", () => {
  it("does not hold the commits that it told of", async () => {
    setFlagsFromString("--expose-gc")
    const collect = runInNewContext("gc") as () => void
    const match = hosted(Heroes, None, ["0", "1"], {}, () => ({ [Go.Walk.id]: 1 })), pages = [match.page(["0"]), match.page(["1"])]
    const commits: WeakRef<object>[] = []
    for (let tick = 1; tick <= 60; tick++) {
      match.tick()
      commits.push(new WeakRef(match.state.game))
      for (const page of pages) page.take()
    }
    // Whatever a `WeakRef` was made of lives at least until the end of the job.
    await new Promise(resolve => setTimeout(resolve))
    collect()
    expect(commits.filter(commit => commit.deref() !== undefined).length).toBeLessThan(5)
  })
})

/** The first player gets a number that JSON does not have, and nobody else may know it. */
class Purse extends Node.Service<Purse>()("Purse", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, coins = yield* Node.state(0 as unknown, { known: Known.owner })
    yield* Node.after("200 millis", slot === 0 ? coins.set(1n) : coins.set(1))
    return { coins: Effect.orElseSucceed(coins.get, () => "?") }
  })
}) {}
class Bank extends Node.Service<Bank>()("Bank", {
  make: Effect.map(Player.each("Purses", Purse), purses => ({ coins: Effect.flatMap(purses.all, Effect.forEach(({ coins }) => coins)) }))
}) {}

it.effect("a room ends the link of a player whom it cannot tell what they may know, and plays on with the others", () => Effect.gen(function*() {
  const game = Node.simulation(Bank, { authority: "server" }), room = yield* Room.open(game, { name: "bank" })
  const come = Effect.gen(function*() {
    const [here, there] = yield* Transport.pair({ capacity: 512 })
    yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(there), room.admit)))
    yield* here.send(greeting({ room: "bank", game: game.name, rules: compiledOf(game).version, props: {}, pass: null, seats: [0] }))
    const page = yield* Effect.forkScoped(attend(game, here, None, { match: "bank" }))
    yield* Effect.repeat(Effect.andThen(room.advance, settle), { times: 3 })
    return yield* Fiber.join(page)
  })
  const first = yield* come, second = yield* come, outcomes: Exit.Exit<unknown, unknown>[] = []
  for (let i = 0; i < 30; i++) {
    outcomes.push(yield* Effect.exit(first.advance([Input.neutral])))
    yield* second.advance([Input.neutral])
    yield* settle
    yield* room.advance
    yield* settle
  }
  expect(Exit.isSuccess(outcomes[0]!)).toBe(true)
  expect(Exit.isFailure(outcomes.at(-1)!)).toBe(true)
  expect(second.beat().of(undefined)!.view.read((bank: any) => bank.coins)).toEqual([1])
}).pipe(Effect.scoped))
