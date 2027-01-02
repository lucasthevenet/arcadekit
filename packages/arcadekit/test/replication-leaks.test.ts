/**
 * What a page is never sent. Each test plays the same match twice, in a room with real pages, and the two differ only in
 * what one page may not know. If anything of it reached that page, in a view, in an id or in the order of the packets, then
 * what it was sent would differ as well. So it has to be the same to the byte.
 */
import { Effect, Layer, Option, Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { CardGame, Felt, Hand, hz, Lay, TableView } from "./fixtures/cards/cards.ts"
import { Beast, MoorGame, MoorView, sight, Walk, WalkKeys } from "./fixtures/fog.ts"

/** The streams of a link have random names. Here they are numbered as they come. */
const readable = (packets: readonly string[]) => {
  const names = new Map<string, string>()
  return packets.map(packet => packet.replace(/"stream":"([^"]+)"/g, (_, name: string) => {
    if (!names.has(name)) names.set(name, `stream ${names.size}`)
    return `"stream":"${names.get(name)}"`
  }))
}
const settle = Effect.gen(function*() { for (let i = 0; i < 8; i++) yield* Effect.yieldNow })

/** Pages that join one room in turn, with every packet that the room sent to each. */
const online = <R>(open: Effect.Effect<Room.Room, unknown, R>) => Effect.gen(function*() {
  const room = yield* Effect.orDie(open), scope = yield* Effect.scope, sent: string[][] = []
  const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 }), packets: string[] = []
      sent.push(packets)
      const tapped: Transport.Connection = {
        ...there, send: packet => Effect.suspend(() => {
          packets.push(String(packet))
          return there.send(packet)
        })
      }
      yield* Effect.forkIn(Effect.ignore(Effect.flatMap(Room.greet(tapped), caller => room.admit(caller))), scope)
      return here
    })
  }))
  const ticks: Effect.Effect<void, unknown, Scope.Scope>[] = []
  const beat = Effect.fnUntraced(function*(times = 1) {
    for (let i = 0; i < times; i++) {
      for (const tick of ticks) {
        yield* Effect.orDie(tick)
        yield* settle
      }
      yield* Effect.orDie(room.advance)
      yield* settle
    }
  })
  const join = Effect.fnUntraced(function*<Root, E>(page: Effect.Effect<Story.Local<Root>, E, Scope.Scope | Session.Transport>) {
    const story = yield* Effect.provide(page, transport)
    ticks.push(story.tick())
    yield* beat(6)
    return story
  })
  return { room, beat, join, sent: (page: number) => readable(sent[page]!) }
})

/** What nobody but the server may hold, however it is spelled. */
const ofTheServer = /checkpoint|cells|children|random|roster|frames|seed|"Start"|"Commit"/
const tags = (packets: readonly string[]) => new Set(packets.map(packet => (JSON.parse(packet) as { readonly _tag: string })._tag))

class Seated extends Node.Service<Seated>()("Seated", {
  make: Effect.fnUntraced(function*({ plays }: { readonly plays: boolean }) {
    const table = yield* Replica.watch("Table", TableView, {
      at: Session.room("table"), ...(!plays && { playing: Effect.succeed([]) })
    })
    return { felt: Effect.map(table.all(Felt), ([felt]) => felt!), hands: table.all(Hand) }
  })
}) {}
const SeatedView = Browser.node(Seated, h => h.main())
const sitting = (plays = true) => Story.run(SeatedView, { dt: 1 / hz, props: { plays } }).pipe(Effect.provide(Input.layer()))

describe("a card game", () => {
  /** What a page knows of a hand besides what everybody does. */
  const own = (cards: readonly number[], down: number | null = null) => ({ cards: Option.some(cards), down: Option.some(down) })
  const closed = { cards: Option.none(), down: Option.none() }
  /** The first player gets the top three cards, and the second the next three. */
  const evening = (order: readonly number[], seed: number, lays: number) => Effect.gen(function*() {
    const table = yield* online(Room.open(CardGame, { name: "table", seed, props: { order }, shows: TableView }))
    const ada = yield* table.join(sitting()), bo = yield* table.join(sitting()), watcher = yield* table.join(sitting(false))
    const before = (yield* bo.read(page => page.hands))[1]!
    // The card lies face down, so from now on the others know that there is one.
    yield* bo.tell(0, new Lay({ card: lays }))
    yield* table.beat(12)
    return { ...table, ada, bo, watcher, before }
  })
  const one = evening([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 1, 5)
  const two = evening([1, 2, 3, 10, 11, 12, 9, 8, 7, 6, 5, 4], 2, 11)

  it.effect("sends the same to a page whatever the other hand, the deck and the card face down are", () => Effect.gen(function*() {
    const a = yield* one, b = yield* two
    for (const [who, page] of [["the other player", 0], ["a spectator", 2]] as const) {
      expect(a.sent(page).length, who).toBeGreaterThan(15)
      expect(a.sent(page), who).toEqual(b.sent(page))
      expect(a.sent(page).join("\n"), who).not.toMatch(ofTheServer)
      expect(tags(a.sent(page)), who).toEqual(new Set(["Link", "Full", "Delta"]))
    }
    // The page that holds the hand does get it, so the test can tell.
    expect(a.sent(1)).not.toEqual(b.sent(1))
    expect([a.before, b.before]).toMatchObject([own([4, 5, 6]), own([10, 11, 12])])
    expect((yield* a.bo.read(page => page.hands))[1]).toMatchObject(own([4, 6], 5))
    const open = { slot: 0, count: 3, laid: false, won: 0, ...own([1, 2, 3]) }
    expect(yield* a.ada.read(page => page.hands)).toEqual([open, { slot: 1, count: 2, laid: true, won: 0, ...closed }])
    expect(yield* a.watcher.read(page => page.hands)).toEqual([{ ...open, ...closed }, { slot: 1, count: 2, laid: true, won: 0, ...closed }])
  }).pipe(Effect.scoped))

  it.effect("turns both cards over once both lie there, and deals the next ones to their players alone", () => Effect.gen(function*() {
    const { ada, bo, beat, sent } = yield* one
    const upTo = sent(0).length
    yield* ada.tell(0, new Lay({ card: 9 }))
    yield* beat(12)
    // It is not in this hand, so the rules pay no attention.
    expect((yield* ada.read(page => page.felt)).trick).toEqual([])
    yield* ada.tell(0, new Lay({ card: 2 }))
    yield* beat(12)
    expect(yield* ada.read(page => page.felt)).toEqual({ left: 4, trick: [2, 5] })
    const seats = [{ slot: 0, count: 3, laid: false, won: 0 }, { slot: 1, count: 3, laid: false, won: 1 }] as const
    expect(yield* ada.read(page => page.hands)).toEqual([{ ...seats[0], ...own([1, 3, 7]) }, { ...seats[1], ...closed }])
    expect(yield* bo.read(page => page.hands)).toEqual([{ ...seats[0], ...closed }, { ...seats[1], ...own([4, 6, 8]) }])
    const told = sent(0).slice(upTo).map(packet => JSON.parse(packet) as { readonly put?: readonly (readonly [number, { readonly cards?: readonly number[] }])[] })
    const cards = told.flatMap(({ put }) => put ?? []).flatMap(([, { cards }]) => cards ?? [])
    expect(cards).toContain(7)
    expect(cards.filter(card => [4, 6, 8].includes(card))).toEqual([])
  }).pipe(Effect.scoped))
})

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.gen(function*() {
    return { beasts: (yield* Replica.watch("Moor", MoorView, { at: Session.room("moor") })).all(Beast) }
  })
}) {}
const LampView = Browser.node(Lamp, h => h.main())
const lamp = Story.run(LampView).pipe(Effect.provide(Input.layer(WalkKeys)))

describe("a game with fog", () => {
  interface Beast { readonly name: string; readonly x: number; readonly speed: number }
  const night = (beasts: readonly Beast[], ticks: number, seed: number) => Effect.gen(function*() {
    const moor = yield* online(Room.open(MoorGame, { name: "moor", seed, props: { beasts }, shows: MoorView }))
    const near = yield* moor.join(lamp), far = yield* moor.join(lamp)
    yield* near.hold(0, Walk.X, 1)
    yield* moor.beat(4)
    yield* near.hold(0, Walk.X, 0)
    yield* moor.beat(ticks)
    return { ...moor, near, far }
  })
  const fox = { name: "fox", x: 20, speed: 0.1 }

  it.effect("sends the same to a page whatever moves out of its sight", () => Effect.gen(function*() {
    const a = yield* night([fox, { name: "wolf", x: 990, speed: 0.5 }], 30, 1)
    const b = yield* night([{ name: "bear", x: 700, speed: -3 }, fox, { name: "wolf", x: 1010, speed: -0.5 }, { name: "owl", x: 5000, speed: 9 }], 30, 2)
    expect(a.sent(0).length).toBeGreaterThan(20)
    expect(a.sent(0)).toEqual(b.sent(0))
    expect(a.sent(0).join("\n")).not.toMatch(ofTheServer)
    expect(a.sent(0).join("\n")).not.toMatch(/wolf|bear|owl/)
    expect(a.sent(0).join("\n")).toContain("fox")
    expect(a.sent(1)).not.toEqual(b.sent(1))
    expect((yield* a.far.read(page => page.beasts)).map(({ name }) => name)).toEqual(["wolf"])
  }).pipe(Effect.scoped))

  it.effect("tells of a beast from when it comes near until it has gone, and never of where it is after that", () => Effect.gen(function*() {
    const moor = yield* online(Room.open(MoorGame, { name: "moor", props: { beasts: [{ name: "wolf", x: 120, speed: -2 }] }, shows: MoorView }))
    const page = yield* moor.join(lamp), met: (number | undefined)[] = []
    for (let i = 0; i < 120; i++) {
      yield* moor.beat()
      const [beast] = yield* page.read(page => page.beasts)
      met.push(beast?.x)
    }
    const first = met.findIndex(x => x !== undefined), last = met.findLastIndex(x => x !== undefined)
    expect(first).toBeGreaterThan(10)
    expect(last).toBeLessThan(110)
    expect(met.slice(first, last + 1)).not.toContain(undefined)
    expect(Math.abs(met[first]!)).toBeLessThanOrEqual(sight.enter)
    expect(Math.abs(met[last]!)).toBeLessThanOrEqual(sight.exit)
    interface Packet {
      readonly add?: readonly (readonly [number, string, number | null, boolean, { readonly x: number }])[]
      readonly put?: readonly (readonly [number, { readonly x: number }])[]
    }
    const packets = moor.sent(0).map(packet => JSON.parse(packet) as Packet)
    const spots = packets.flatMap(({ add = [], put = [] }) => [...add.filter(([, type]) => type === "Beast").map(one => one[4].x), ...put.map(([, { x }]) => x)])
    expect(spots.length).toBeGreaterThan(20)
    for (const x of spots) expect(Math.abs(x)).toBeLessThanOrEqual(sight.exit)
  }).pipe(Effect.scoped))

  it.effect("gives a beast that comes back another number, so a page cannot tell that it is the one it knew", () => Effect.gen(function*() {
    const moor = yield* online(Room.open(MoorGame, { name: "moor", props: { beasts: [{ name: "wolf", x: 20, speed: 0 }] }, shows: MoorView }))
    const page = yield* moor.join(lamp)
    yield* page.hold(0, Walk.X, 1)
    yield* moor.beat(30)
    expect(yield* page.read(page => page.beasts)).toEqual([])
    yield* page.hold(0, Walk.X, -1)
    yield* moor.beat(30)
    expect((yield* page.read(page => page.beasts)).map(({ name }) => name)).toEqual(["wolf"])
    const added = moor.sent(0).flatMap(packet => (JSON.parse(packet) as { readonly add?: readonly (readonly [number, string])[] }).add ?? [])
    expect(new Set(added.filter(([, type]) => type === "Beast").map(([id]) => id))).toEqual(new Set([2, 3]))
  }).pipe(Effect.scoped))
})
