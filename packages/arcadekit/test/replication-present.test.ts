/**
 * What a page makes of its views before it shows them. It is a matter of the page alone: it changes neither what is confirmed
 * nor a byte of what goes over the link, and the card game and the walk in the fog do not know of it.
 */
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { CardGame, dealt } from "./fixtures/cards/cards.ts"
import { hz, Lay, TableView } from "./fixtures/cards/cards-contract.ts"
import { sorted } from "./fixtures/cards/cards-sorted.ts"
import { MoorGame, seen } from "./fixtures/fog.ts"
import { MoorView, Walk, WalkKeys } from "./fixtures/fog-contract.ts"
import { lingering } from "./fixtures/fog-lingering.ts"

/** A page at home asks for no room. */
const alone = Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.die("no room") }))
const settle = Effect.gen(function*() { for (let i = 0; i < 8; i++) yield* Effect.yieldNow })

/** A way to one room, with every packet of both directions. */
const served = <E, R>(open: Effect.Effect<Room.Room, E, R>, players = 1) => Effect.gen(function*() {
  const room = yield* Effect.orDie(open), scope = yield* Effect.scope, packets: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      const tap = (way: string, link: Transport.Connection): Transport.Connection => ({
        ...link, send: packet => Effect.suspend(() => {
          packets.push(way + String(packet).replace(/"stream":"[^"]+"/, ""))
          return link.send(packet)
        })
      })
      yield* Effect.forkIn(Effect.ignore(Effect.flatMap(Room.greet(tap("<", there)), caller => room.admit(caller, { players }))), scope)
      return tap(">", here)
    })
  }))
  const beat = Effect.fnUntraced(function*<E, R>(tick: Effect.Effect<void, E, R>, times = 1) {
    for (let i = 0; i < times; i++) {
      yield* Effect.orDie(tick)
      yield* settle
      yield* Effect.orDie(room.advance)
      yield* settle
    }
  })
  return { layer, packets, beat }
})

const beasts = [{ name: "fox", x: 20, speed: 4 }], order = [3, 1, 2, 12, 5, 9, 4, 6, 7, 8, 10, 11]
type Presented<C extends Replica.Any> = readonly Replica.Presentation<C>[]

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*({ at, present }: { readonly at: Session.Place; readonly present: Presented<typeof MoorView> }) {
    const moor = yield* Replica.add("Moor", seen, { props: { beasts }, at, present })
    const drawn = yield* Node.state(-1), sure = yield* Node.state(-1)
    const count = ({ first }: Replica.Views<typeof MoorView>, to: typeof drawn) =>
      Node.process(Effect.flatMap(first, view => to.set(Option.match(view, { onNone: () => 0, onSome: ({ entities }) => entities.length }))))
    yield* count(moor.shown, drawn)
    yield* count(moor.confirmed, sure)
    return {
      confirmed: moor.confirmed.first, shown: moor.shown.first, agreed: Node.confirmed(moor.shown.first),
      sure: Node.confirmed(sure.get), drawn: Node.confirmed(drawn.get)
    }
  })
}) {}
const LampView = Browser.node(Lamp, h => h.main())
const lamp = (at: Session.Place, present: Presented<typeof MoorView> = []) =>
  Story.run(LampView, { props: { at, present } }).pipe(Effect.provide(Input.layer(WalkKeys)))
const ids = (view: Option.Option<MoorView> | undefined) =>
  Option.match(view ?? Option.none(), { onNone: () => [], onSome: ({ entities }) => entities.map(({ id }) => id) })

describe("a beast that lingers", () => {
  const night = (present: Presented<typeof MoorView>) => Effect.gen(function*() {
    const moor = yield* served(Room.open(MoorGame, { name: "moor", seed: 1, props: { beasts }, shows: seen }))
    const page = yield* Effect.provide(lamp(Session.room("moor"), present), moor.layer), met: (readonly [number, number])[] = []
    for (let i = 0; i < 80; i++) {
      yield* moor.beat(page.tick())
      const confirmed = yield* page.read(lamp => lamp.confirmed)
      met.push([ids(confirmed).length, ids(yield* page.read(lamp => lamp.shown)).length])
      expect(yield* page.read(lamp => lamp.agreed)).toEqual(confirmed)
    }
    return { met, packets: moor.packets }
  }).pipe(Effect.scoped, Effect.provide(alone))
  const there = (met: readonly (readonly [number, number])[], at: 0 | 1) => met.filter(all => all[at] === 1).length

  it.effect("stays on the page for as long as it says, and nothing else goes over the link for it", () => Effect.gen(function*() {
    const plain = yield* night([]), lit = yield* night([lingering(30)])
    expect(there(lit.met, 0)).toBeGreaterThan(3)
    expect(there(lit.met, 0)).toBe(there(plain.met, 0))
    expect(there(plain.met, 1)).toBe(there(plain.met, 0))
    // It is gone once the tick is the one that was said, so it was there in the 29 between.
    expect(there(lit.met, 1) - there(lit.met, 0)).toBe(29)
    expect(lit.packets.length).toBeGreaterThan(100)
    expect(lit.packets).toEqual(plain.packets)
  }))

  it.effect("does the same on a page at home", () => Effect.gen(function*() {
    const page = yield* lamp(Session.here(), [lingering(30)]), met: (readonly [number, number])[] = []
    for (let i = 0; i < 60; i++) {
      yield* page.tick()
      met.push([ids(yield* page.read(lamp => lamp.confirmed)).length, ids(yield* page.read(lamp => lamp.shown)).length])
    }
    expect(there(met, 1) - there(met, 0)).toBe(29)
  }).pipe(Effect.scoped, Effect.provide(alone)))

  it.effect("is remembered for the player who saw it, and not for the other at the same machine", () => Effect.gen(function*() {
    class Pair extends Node.Service<Pair>()("Pair", {
      make: Effect.gen(function*() {
        const moor = yield* Replica.add("Moor", seen, { props: { beasts }, present: [lingering(30)] })
        return { confirmed: moor.confirmed.all, shown: moor.shown.all }
      })
    }) {}
    const page = yield* Story.run(Browser.node(Pair, h => h.main())).pipe(
      Effect.provide(Input.layerSeats([{ controls: [WalkKeys] }, { controls: [WalkKeys] }])))
    const kept: string[] = []
    for (let i = 0; i < 40; i++) {
      yield* page.tick()
      const sure = yield* page.read(pair => pair.confirmed), shown = yield* page.read(pair => pair.shown)
      expect(shown.length).toBe(2)
      shown.forEach((view, i) => { if (view.entities.length > sure[i]!.entities.length) kept.push(view.player!.id) })
    }
    expect(new Set(kept)).toEqual(new Set(["0"]))
  }).pipe(Effect.scoped, Effect.provide(alone)))
})

class Fan extends Node.Service<Fan>()("Fan", {
  make: Effect.fnUntraced(function*({ table }: { readonly table: Replica.Match<typeof TableView> }) {
    const { id } = yield* Seat.Me, me = yield* Player.Me
    const cards = ({ own }: Replica.Views<typeof TableView>) =>
      Effect.provideService(Effect.map(own, view => Option.getOrUndefined(view)?.owner?.cards), Player.Me, me)
    return { hand: Effect.map(Effect.all([cards(table.shown), cards(table.confirmed)]), ([shown, confirmed]) => ({ seat: id, shown, confirmed })) }
  })
}) {}
class Parlor extends Node.Service<Parlor>()("Parlor", {
  make: Effect.fnUntraced(function*({ at, playing }: { readonly at: Session.Place; readonly playing: readonly Seat.Id[] }) {
    const table = yield* Replica.add("Table", dealt, { props: { order }, at, present: [sorted], playing: Effect.succeed(playing) })
    const fans = yield* Seat.each("Fans", Fan, { in: table, props: () => ({ table }) })
    return { hands: Effect.flatMap(fans.all, Effect.forEach(({ hand }) => hand)), shown: table.shown.all }
  })
}) {}
const ParlorView = Browser.node(Parlor, h => h.main())
const parlor = (at: Session.Place, seats = [0, 1]) => Story.run(ParlorView, { dt: 1 / hz, props: { at, playing: seats.map(seat => Seat.Id.make(seat)) } })
  .pipe(Effect.provide(Input.layerSeats([{ controls: [] }, { controls: [] }])))
const hands = [{ seat: 0, shown: [1, 2, 3], confirmed: [3, 1, 2] }, { seat: 1, shown: [5, 9, 12], confirmed: [12, 5, 9] }]

it.effect("one screen shows two people their own hands in order, at home and in a room, and a spectator none", () => Effect.gen(function*() {
  const home = yield* parlor(Session.here())
  yield* home.tick(3)
  expect(yield* home.read(page => page.hands)).toEqual(hands)
  const table = yield* served(Room.open(CardGame, { name: "table", props: { order }, shows: dealt }), 2)
  const away = yield* Effect.provide(parlor(Session.room("table")), table.layer)
  yield* table.beat(away.tick(), 12)
  expect(yield* away.read(page => page.hands)).toEqual(hands)
  // The card that is laid is the one that was clicked, wherever the page shows it.
  yield* away.tell(0, new Lay({ card: 1 }))
  yield* table.beat(away.tick(), 12)
  expect((yield* away.read(page => page.hands))[0]).toEqual({ seat: 0, shown: [2, 3], confirmed: [3, 2] })
  const other = yield* Effect.provide(parlor(Session.room("table"), []), table.layer)
  yield* table.beat(other.tick(), 12)
  expect((yield* other.read(page => page.shown)).map(({ player, owner }) => [player, owner])).toEqual([[null, undefined]])
}).pipe(Effect.scoped, Effect.provide(alone)))

describe("whose word it is", () => {
  it.effect("what a page keeps of what is shown is a guess, and of what is confirmed is not", () => Effect.gen(function*() {
    // It is the same rule without a presentation, so a page does not break when it gets one.
    for (const present of [[], [lingering(3)]]) {
      const page = yield* lamp(Session.here(), present)
      yield* page.tick(3)
      expect(yield* page.read(lamp => lamp.sure)).toBe(1)
      expect(String(yield* Effect.flip(Effect.sandbox(Effect.suspend(() => page.read(lamp => lamp.drawn)))))).toMatch(/only predicted/)
    }
  }).pipe(Effect.scoped, Effect.provide(alone)))

  it.effect("what is shown is drawn on its way from the tick before, as anything else of a match", () => Effect.gen(function*() {
    const twice = Replica.present(MoorView, () => ({ owner }) => ({ owner: (owner ?? 0) * 2 }))
    let drawn: readonly number[] = []
    class Map2D extends Node.Service<Map2D>()("Map", {
      make: Effect.gen(function*() {
        const moor = yield* Replica.add("Moor", seen, { props: { beasts }, present: [twice] })
        const x = ({ first }: Replica.Views<typeof MoorView>) => Node.between(Effect.map(first, view => Option.getOrUndefined(view)?.owner ?? 0))
        yield* Canvas.paint(() => Effect.map(Effect.all([x(moor.shown), x(moor.confirmed)]), all => {
          drawn = all
          return null
        }))
      })
    }) {}
    const view = Browser.surface(Map2D, { size: [10, 10] })
    const page = yield* Story.run(view).pipe(Effect.provide([Input.layer(WalkKeys), Canvas.layer]))
    yield* page.hold(0, Walk.X, 1)
    yield* page.tick(3)
    page.paint(view, { alpha: 0 })
    const [start = 0] = drawn
    page.paint(view, { alpha: 0.5 })
    expect(drawn).toEqual([start + 5, (start + 5) / 2])
    page.paint(view, { alpha: 1 })
    expect(drawn).toEqual([start + 10, (start + 10) / 2])
  }).pipe(Effect.scoped, Effect.provide(alone)))
})

describe("the list", () => {
  it.effect("runs in order from the first picture on, and nothing in it makes a view that of somebody else", () => Effect.gen(function*() {
    const add = Replica.present(MoorView, () => ({ owner }) => ({ owner: (owner ?? 0) + 1 }))
    const double = Replica.present(MoorView, () => ({ owner }) => ({ owner: (owner ?? 0) * 2 }))
    const steal = Replica.present(MoorView, () => () => ({ player: null, tick: 99, match: "theirs" }) as never)
    const page = yield* lamp(Session.here(), [add, double, steal])
    const { owner, player, tick, match } = Option.getOrThrow((yield* page.read(lamp => lamp.shown))!)
    const confirmed = Option.getOrThrow((yield* page.read(lamp => lamp.confirmed))!)
    expect(owner).toBe(2)
    expect({ player, tick, match }).toEqual({ player: confirmed.player, tick: confirmed.tick, match: confirmed.match })
  }).pipe(Effect.scoped, Effect.provide(alone)))

  it.effect("shows the very view that is confirmed when nothing in it changes anything", () => Effect.gen(function*() {
    const page = yield* lamp(Session.here(), [Replica.present(MoorView, () => () => ({}))])
    yield* page.tick(3)
    const shown = Option.getOrThrow((yield* page.read(lamp => lamp.shown))!)
    expect(shown).toBe(Option.getOrThrow((yield* page.read(lamp => lamp.confirmed))!))
  }).pipe(Effect.scoped, Effect.provide(alone)))
})
