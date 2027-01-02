/**
 * What a replicated peer is told. The authority runs the survey and every connection is served a view made for
 * its own member, so the test reads every packet each connection receives over a whole match, including the first one
 * and a reconnect's, and asks whether anything private to another member is in any of them.
 */
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { ChartView, Dive, DiveKeys, FindSync, hz, OrderSync, Pilot, ReefGame, room, ScoreSync, SubSync } from "./fixtures/replication/replication.ts"
import { type Hosted, many, openHost } from "./hosting.ts"

const steering = (x: number): Input.Frame => ({ actions: { [Dive.Move.x.id]: x }, groups: [] })

/** One connection, with every packet the host sent down it. */
const tap = Effect.gen(function*() {
  const [here, there] = yield* Transport.pair()
  const seen: string[] = []
  yield* Effect.forkScoped(
    Effect.forever(Effect.flatMap(here.receive, packet => Effect.sync(() => void seen.push(String(packet)))))
      .pipe(Effect.catchCause(() => Effect.void))
  )
  return { here, there, seen }
})

/** The whole match: two pilots, a spectator, and a pilot that comes back on a new connection. */
const wholeMatch = (replicated: boolean) =>
  Effect.gen(function*() {
    const host = yield* openHost(many(ReefGame, { room, seats: 2 }), {
      maxPlayers: 2, confirmationDelay: 2, ...(replicated && { shows: ChartView })
    })
    const amber = yield* tap, aqua = yield* tap, watcher = yield* tap
    yield* host.serve("0", amber.there)
    yield* host.serve("1", aqua.there)
    yield* host.serve(null, watcher.there)
    /** One tick, in which the pilot on this link and the other one steer against each other. */
    const drive = (link: Transport.Connection, x: number) => Effect.gen(function*() {
      const tick = host.session.progress().predicted + 1
      yield* Effect.orDie(link.send(host.wire.input(room, tick, { "0": steering(x) })))
      yield* Effect.orDie(aqua.here.send(host.wire.input(room, tick, { "1": steering(-x) })))
      for (let i = 0; i < 5; i++) yield* Effect.yieldNow
      yield* Effect.orDie(host.advance())
    })
    for (let i = 0; i < 90; i++) yield* drive(amber.here, 1)
    // The same member on a new connection hears the match from the start again, and still only its own part of it.
    const again = yield* tap
    yield* host.serve("0", again.there)
    for (let i = 0; i < 40; i++) yield* drive(again.here, -1)
    const committed = host.session.confirmed
    return { host, amber, aqua, watcher, again, committed }
  })

/**
 * Words that only the authority spells: the classes of the reef's own nodes, their state, the seed a peer could replay the
 * survey with, and the frames of every member. A packet of a view carries none of them, whichever member it was made
 * for.
 */
const authorityOnly = ["LanternReef", "Site 0", "Specimen", "Pilots", "cells", "random", "checkpoint", "frames", "maxPrediction"]

class Mirror extends Node.Service<Mirror>()("Mirror", {
  make: () => Input.map(Dive, ({ Move }) => Effect.succeed({ Move: { ...Move, x: -Move.x } }))
}) {}
type Reef = Replica.Watched<typeof ChartView.nodes>
/** All that a page knows of the reef, or nothing while it has no chart. */
const charted = (reef: Reef) => Effect.gen(function*() {
  const [scores] = yield* reef.all(ScoreSync)
  return scores && { tick: yield* reef.tick, scores, subs: yield* reef.all(SubSync), orders: yield* reef.all(OrderSync), finds: yield* reef.all(FindSync) }
})
/** Follows each submarine that this page is shown. */
class Marker extends Node.Service<Marker>()("Marker", { make: ({ x }: Node.Observed<typeof SubSync>) => Effect.succeed({ x }) }) {}
/** A page that shows the chart and sends its steering back, with the room on the other end of an in-process pair. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.fnUntraced(function*({ mirrored = false }: { readonly mirrored?: boolean }) {
    const reef = yield* Replica.watch("Reef", ChartView, { at: Session.room(room), lead: 2 })
    if (mirrored) yield* Seat.each("Mirror", Mirror, { in: reef })
    yield* Node.follow(SubSync, Marker, { in: reef })
    return { reef, chart: charted(reef), markers: Effect.map(Node.all(Marker), all => all.length) }
  })
}) {}
/** A page that wants no station in the match, which is what the room is asked for. */
class Watch extends Node.Service<Watch>()("Watch", {
  make: Effect.fnUntraced(function*() {
    const reef = yield* Replica.watch("Reef", ChartView, { at: Session.room(room), playing: Effect.succeed([]) })
    return { reef, chart: charted(reef) }
  })
}) {}
const DeckView = Browser.node(Deck, h => h.div())
const WatchView = Browser.node(Watch, h => h.div())

function reefRoom() {
  const served: { current?: Hosted; asked?: number; readonly frames: number[] } = { frames: [] }
  const layer = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
    connect: () =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* openHost(many(ReefGame, { room, seats: 1 }), { maxPlayers: 2, shows: ChartView })
        served.current = host
        yield* host.meet("0", there)
        const connection: Transport.Connection = {
          ...here,
          send: packet => {
            const { _tag, tick, seats } = JSON.parse(String(packet)) as {
              readonly _tag: string; readonly tick: number; readonly seats: readonly number[]
            }
            if (_tag === "Greet") served.asked = seats.length
            if (_tag === "Input") served.frames.push(tick)
            return here.send(packet)
          }
        }
        return connection
      })
  })))
  const advance = Effect.suspend(() => served.current === undefined ? Effect.void : Effect.orDie(served.current.advance()))
  /** Let the room answer a page that has asked, and the page show the first chart. */
  const answer = Effect.fnUntraced(function*<R>(story: Story.Local<R>) {
    yield* Effect.sleep("30 millis")
    // The authority confirms its first ticks with this member neutral, because a peer with no view has no tick yet.
    for (let i = 0; i < 4; i++) yield* advance
    yield* Effect.sleep("20 millis")
    yield* story.tick()
  })
  /** Ticks of the page, each followed by one of the room. */
  const play = Effect.fnUntraced(function*<R>(story: Story.Local<R>, ticks: number) {
    for (let i = 0; i < ticks; i++) {
      yield* story.tick()
      yield* advance
    }
    yield* story.tick()
  })
  return { layer, advance, served, answer, play }
}

/** How far to the right the only submarine of a chart is. */
const sub = (chart: Effect.Success<ReturnType<typeof charted>>) => chart!.subs[0]!.x

/** The packets that showed the match. */
const views = (seen: readonly string[]) =>
  seen.filter(packet => ["Full", "Delta"].includes((JSON.parse(String(packet)) as { readonly _tag: string })._tag))

describe("a replicated peer", () => {
  it("is told its own part of the survey and nothing of another member's", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* wholeMatch(true)
      const { amber, aqua, watcher, again } = match
      for (const [who, seen] of [["amber", amber.seen], ["aqua", aqua.seen], ["watcher", watcher.seen],
        ["again", again.seen]] as const) {
        expect(seen.length, who).toBeGreaterThan(0)
        for (const packet of seen) {
          for (const word of authorityOnly) expect(packet, `${who} was told ${word}`).not.toContain(word)
          // Only whom this machine plays, what a view has and why the link ends, so the checkpoint and the commits of
          // the game are not among them.
          expect(["Link", "Full", "Delta", "Refused"], who).toContain((JSON.parse(String(packet)) as { _tag: string })._tag)
        }
      }

      // Every packet decodes under the receiver of the member it was made for, and under no other member's.
      const reader = (player: string | null) =>
        Replica.receiver(ChartView, { player, match: room, history: 4 })
      for (const [player, seen] of [["0", amber.seen], ["1", aqua.seen],
        [null, watcher.seen], ["0", again.seen]] as const) {
        const mine = reader(player)
        for (const packet of views(seen)) expect(() => mine.receive(packet)).not.toThrow()
        const view = mine.latest!
        expect(view.player?.id ?? null).toBe(player)
        // The order a pilot is working on is its own, and a spectator is sent no order at all.
        const subs = view.nodes.flatMap(node => node.type === "SubSync" ? [node] : [])
        const orders = view.nodes.flatMap(node => node.type === "OrderSync" ? [node] : [])
        expect(subs.map(({ mine, data: { slot } }) => [slot, mine])).toEqual([[0, player === "0"], [1, player === "1"]])
        expect(orders.map(({ above, data: { slot } }) => [above, String(slot)])).toEqual(player === null ? [] : [[subs.find(({ mine }) => mine)!.id, player]])
        for (const { data: { count } } of orders) expect(count).toBeLessThan(5)
      }
      // A packet made for one member is refused by another's receiver, so a peer cannot read a neighbour's stream.
      const stranger = reader("1")
      expect(() => stranger.receive(amber.seen[0]!)).toThrow()
    }))), 20_000)

  it("would be told the whole game if the room did not show its listing", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* wholeMatch(false)
      const packets = match.amber.seen.join("\n")
      // This is what a room sends without `shows`, and what the test above proves never happens:
      // the whole reef in the start packet, and every member's frames after it.
      for (const word of authorityOnly) expect(packets).toContain(word)
      expect(JSON.parse(match.amber.seen[0]!)._tag).toBe("Start")
      expect(() =>
        Replica.receiver(ChartView, { player: "0", match: room })
          .receive(match.amber.seen[0]!)
      ).toThrow()
    }))), 20_000)

  it("shows the chart its member was sent, and its steering reaches the authority", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { dt: 1 / hz }).pipe(Effect.provide(Input.layer(DiveKeys)))
      const status = Effect.map(story.read(deck => deck.reef.link), link => link.status), chart = story.read(deck => deck.chart)
      yield* story.tick()
      // The room has not answered inside the first tick, so there is no chart yet.
      expect(yield* status).toBe("connecting")
      expect(yield* chart).toBeUndefined()

      yield* reef.answer(story)
      expect(yield* status).toBe("live")
      const first = yield* chart
      expect(reef.served.asked).toBe(1)
      // The session holds this machine's station in the match.
      expect(yield* story.read(deck => deck.reef.mine)).toEqual([{ seat: 0, player: { id: "0", slot: 0 } }])
      // Its own submarine and the specimens inside its sonar, and no site the ring does not reach.
      expect(first!.subs).toHaveLength(1)
      expect(first!.finds.length).toBeGreaterThan(0)
      expect(first!.orders).toEqual([{ slot: 0, target: "Starfish", count: 0 }])

      // The frames of this machine travel to the authority, which is the only end that moves the submarine.
      const started = sub(first)
      yield* story.hold(0, Dive.Move.x, 1)
      yield* reef.play(story, 24)
      expect(sub(yield* chart)).toBeGreaterThan(started)
      // This machine runs no game, so there is no pilot on it to ask.
      expect(yield* story.look(Pilot, pilot => pilot.sets)).toBeUndefined()
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends its steering as the page maps it", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { dt: 1 / hz, props: { mirrored: true } }).pipe(Effect.provide(Input.layer(DiveKeys)))
      const chart = story.read(deck => deck.chart)
      yield* story.tick()
      yield* reef.answer(story)
      const started = sub(yield* chart)
      yield* story.hold(0, Dive.Move.x, 1)
      yield* reef.play(story, 24)
      expect(sub(yield* chart)).toBeLessThan(started)
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends a frame for every tick after its first view, because the authority waits for each of them", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { dt: 1 / hz }).pipe(Effect.provide(Input.layer(DiveKeys)))
      yield* story.tick()
      yield* reef.answer(story)
      yield* story.tick()
      const { frames } = reef.served
      // A view tells of a confirmed tick, and the very next one is the first this machine can still play.
      expect(frames[0]).toBe(reef.served.current!.session.confirmed.tick + 1)
      yield* reef.play(story, 12)
      expect(frames.length).toBeGreaterThan(6)
      expect(frames).toEqual(frames.map((_, i) => frames[0]! + i))
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("asks the room for no station when it only wants to watch", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(WatchView, { dt: 1 / hz }).pipe(Effect.provide(Input.layer(DiveKeys)))
      yield* story.tick()
      yield* reef.answer(story)
      expect(reef.served.asked).toBe(0)
      const chart = yield* story.read(watch => watch.chart)
      // A spectator is sent no order, and holds no station in the match it is watching.
      expect([chart!.subs.length, chart!.orders]).toEqual([1, []])
      expect(chart!.finds).toEqual([])
      expect(yield* story.read(watch => watch.reef.mine)).toEqual([])
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)
})

describe("the link of a page that is shown a match", () => {
  const deck = Effect.fnUntraced(function*(reef: ReturnType<typeof reefRoom>, dt = 1 / hz) {
    const story = yield* Story.run(DeckView, { dt }).pipe(Effect.provide(Input.layer(DiveKeys)))
    yield* story.tick()
    yield* reef.answer(story)
    return { story, link: story.read(deck => deck.reef.link), chart: story.read(deck => deck.chart) }
  })

  it("lets the room go on while a browser has stopped the clock of a hidden page", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story } = yield* deck(reef)
      yield* story.hold(0, Dive.Move.x, 1)
      yield* reef.play(story, 10)
      const sent = reef.served.frames.length
      const hidden = Effect.fnUntraced(function*(ticks: number) {
        for (let i = 0; i < ticks; i++) {
          yield* reef.advance
          yield* Effect.sleep(1)
        }
      })
      // The page may only be slow for a moment, and then it speaks for itself.
      yield* hidden(hz / 2 - 1)
      expect(reef.served.frames.length).toBe(sent)
      yield* hidden(40)
      expect(reef.served.frames.length).toBeGreaterThan(sent + 20)
      // Nobody holds the stick any more, so the submarine has stopped.
      const x = () => reef.served.current!.session.confirmed.game.read(() => Effect.flatMap(Node.all(Pilot), ([pilot]) => pilot!.x))
      const still = x()
      yield* hidden(10)
      expect(x()).toBe(still)
      expect(new Set(reef.served.frames).size).toBe(reef.served.frames.length)
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("ends when the room closes, and says why", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, link, chart } = yield* deck(reef)
      expect(yield* link).toMatchObject({ status: "live", member: "0" })
      expect(yield* story.read(deck => deck.markers)).toBe(1)
      yield* reef.served.current!.close
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect(yield* link).toMatchObject({ status: "refused", reason: "closed" })
      expect(yield* story.read(deck => deck.markers)).toBe(0)
      expect(yield* chart).toBeUndefined()
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("is refused to a page that runs at another rate than the room", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { link, chart } = yield* deck(reef, 1 / 60)
      expect(yield* link).toMatchObject({ status: "refused", reason: "version" })
      expect(yield* chart).toBeUndefined()
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)
})

/** A card table: a hand is private to its player, and only the page can play a card or clear the table. */
const Cards = Input.actions("Cards", {
  Clear: Input.button(),
  Fan: Input.axis()
})
const CardsKeys = Input.bind(Cards, { Clear: [], Fan: [Input.wheel("y")] })
class Play extends Message.player("Cards.Play", { card: Schema.Int }) {}
class Whisper extends Message.player("Cards.Whisper", { text: Schema.String }) {}
class ClearedSync extends Replica.Sync<ClearedSync>()("ClearedSync", { times: Schema.Int }) {}
class HandSync extends Replica.Sync<HandSync>()("HandSync", { cards: Schema.Array(Schema.Int) }) {}
const Felt = Replica.define({ name: "Felt", version: 1, accepts: [Play], nodes: [ClearedSync, HandSync] })
/** Each player is shown their own hand, and nobody else's is there. */
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const cards = yield* Node.state<readonly number[]>([1, 2, 3]), fanned = yield* Node.state(0)
    yield* Node.connect(Player.of(player).told(Play), ({ card }) => cards.update(all => all.filter(it => it !== card)))
    yield* Node.process(Effect.gen(function*() {
      const { Fan } = yield* Player.of(player).read(Cards)
      yield* fanned.update(n => n + Fan)
    }))
    yield* HandSync.add("Sync", { cards: cards.get }, { visibleTo: viewer => viewer.is(player) })
    return { player, cards: cards.get, fanned: fanned.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*() {
    const cleared = yield* Node.state(0), hands = yield* Node.group("Hands", Hand)
    yield* Node.connect(Player.joined, ({ id: player }) => hands.spawn({ player }))
    yield* Node.connect(Player.left, ({ id: left }) => hands.free(({ player }) => player === left))
    yield* Node.connect(Player.anyone.pressed(Cards.Clear), () => cleared.update(n => n + 1))
    yield* ClearedSync.add("Sync", { times: cleared.get })
    return { times: cleared.get, hand: (player: string) => Effect.map(hands.all, all => all.find(it => it.player === player)) }
  })
}) {}
const TableGame = Node.simulation(Table, { input: [Cards], accepts: [Play] })
/** The cards of one player, and none for a player without a hand. */
const cardsOf = (player: string) => Effect.fnUntraced(function*({ hand }: Effect.Success<ReturnType<typeof Table.make>>) {
  const mine = yield* hand(player)
  return mine ? yield* mine.cards : []
})
class Place extends Node.Service<Place>()("Place", {
  make: () => Effect.map(Replica.watch("Table", Felt, { at: Session.room("table"), lead: 2 }), table => ({ table }))
}) {}
const PlaceView = Browser.node(Place, h => h.div(
  h.button.attr("id", "play").on("click", new Play({ card: 2 })).children("Play"),
  h.button.attr("id", "clear").on("click", Cards.Clear).children("Clear")
))

/** A page at the table, and the host on the other end of an in-process pair. */
const seated = Effect.gen(function*() {
  const host = yield* openHost(many(TableGame, { room: "table", seats: 2 }), { confirmationDelay: 1, shows: Felt })
  /** Every packet this machine sent. */
  const packets: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair()
      yield* host.meet("1", there)
      const send: typeof here.send = packet => {
        packets.push(String(packet))
        return here.send(packet)
      }
      return { ...here, send }
    })
  }))
  const story = yield* Effect.provide(Story.run(PlaceView), [layer, Input.layer(CardsKeys)])
  const tick = Effect.orDie(Effect.provide(Effect.gen(function*() {
    yield* story.tick()
    yield* Effect.orDie(host.advance())
    yield* Effect.sleep(1)
  }), layer))
  for (let i = 0; i < 6; i++) yield* tick
  const hand = (player: string) => host.session.confirmed.game.read(cardsOf(player))
  return { host, story, tick, hand, packets }
})

describe("a click in the view of a replicated peer", () => {
  it("reaches the hand its player owns and nobody else's", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, tick, hand } = yield* seated
      yield* story.click(Place, new Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(hand("1")).toEqual([1, 3])
      expect(hand("0")).toEqual([1, 2, 3])
      expect(yield* story.read(place => place.table.all(HandSync))).toEqual([{ cards: [1, 3] }])
    }))))

  it("sends the authority no message its listing does not accept", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, tick, packets } = yield* seated
      yield* story.click(Place, new Whisper({ text: "a secret" }))
      yield* story.click(Place, new Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(packets.join()).toContain(Play.tag)
      expect(packets.join()).not.toMatch(/Whisper|a secret/)
    }))))

  it("reaches the table everyone shares once, and is not lost while the peer holds", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, story, tick } = yield* seated
      // The host stands still, so this peer runs out of ticks it may speak for and has to hold.
      for (let i = 0; i < 6; i++) yield* story.tick()
      yield* story.click(Place, Cards.Clear)
      for (let i = 0; i < 3; i++) yield* story.tick()
      for (let i = 0; i < 8; i++) yield* tick
      expect(host.session.confirmed.game.read(table => table.times)).toBe(1)
    }))))
})

it("counts each notch of a wheel once however long a replicated peer holds", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { host, story, tick } = yield* seated
    // The host stands still for most of these ticks, so the peer sends the notches of many of them together.
    yield* story.hold(0, Cards.Fan, 1)
    for (let i = 0; i < 9; i++) yield* story.tick()
    yield* story.hold(0, Cards.Fan, 0)
    for (let i = 0; i < 16; i++) yield* tick
    const fanned = host.session.confirmed.game.read(({ hand }) => Effect.flatMap(hand("1"), mine => mine!.fanned))
    expect(fanned).toBe(9)
  }))))

it("holds still on a tick that brought no news instead of moving again", () => {
  const reef = reefRoom()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const drawn: number[] = []
    class Plot extends Node.Service<Plot>()("Plot", {
      make: Effect.fnUntraced(function*() {
        const deck = yield* Deck.add("Deck", {}), x = Effect.map(deck.chart, chart => chart ? sub(chart) : 0)
        yield* Canvas.paint(() => Effect.map(Node.between(x), x => (drawn.push(x), null)))
        return { x }
      })
    }) {}
    const Chart = Browser.surface(Plot, { size: [10, 10] })
    const story = yield* Story.run(Chart, { dt: 1 / hz }).pipe(Effect.provide(Input.layer(DiveKeys)))
    const at = story.read(plot => plot.x)
    /** Where the submarine is drawn, this far from the last tick of the page to the newest. */
    const seen = (alpha: number) => {
      story.paint(Chart, { alpha })
      return drawn.at(-1)
    }
    yield* story.tick()
    yield* Effect.sleep("30 millis")
    yield* story.hold(0, Dive.Move.x, 1)
    // A view is one tick of the authority at least, so play until a tick of the page brings another one.
    let before = yield* at, now = before
    for (let i = 0; i < 60 && (before === 0 || before === now); i++) {
      yield* reef.advance
      yield* Effect.sleep(1)
      yield* story.tick()
      before = now
      now = yield* at
    }
    expect(before).toBeGreaterThan(0)
    expect(now).toBeGreaterThan(before!)
    expect([seen(0), seen(0.5), seen(1)]).toEqual([before, (before! + now!) / 2, now])
    // Nothing arrives before the next tick, so there is nothing to move between.
    yield* story.tick()
    expect(yield* at).toBe(now)
    expect([seen(0), seen(0.5)]).toEqual([now, now])
  })).pipe(Effect.provide([reef.layer, Canvas.layer])))
}, 20_000)
