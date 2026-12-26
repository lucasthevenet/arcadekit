/**
 * What a replicated peer is told. The authority runs the survey and every connection is served a projection made for
 * its own member, so the test reads every packet each connection receives over a whole match, including the first one
 * and a reconnect's, and asks whether anything private to another member is in any of them.
 */
import { type Context, Effect, Layer, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, type Player, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { type Chart, ChartView, Dive, Pilot, ReefGame, room, signature, survey } from "./fixtures/replication/replication.ts"

const steering = (x: number): Input.Frame => ({ actions: { [Dive.X.id]: x }, groups: [], messages: [] })

/** One connection, with every packet the host sent down it. */
const tap = Effect.gen(function*() {
  const [here, there] = yield* Transport.pair()
  const seen: string[] = []
  yield* Effect.forkScoped(
    Effect.forever(Effect.flatMap(here.receive, packet => Effect.sync(() => void seen.push(packet))))
      .pipe(Effect.catchCause(() => Effect.void))
  )
  return { here, there, seen }
})

/** The whole match: two pilots, a spectator, and a pilot that comes back on a new connection. */
const wholeMatch = (replicated: boolean) =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(Session.online(ReefGame, { room, seats: 1 }), {
      match: room, signature, authority: "reef", maxPlayers: 2, confirmationDelay: 2,
      ...(replicated ? { replication: survey } : {})
    })
    const amber = yield* tap, aqua = yield* tap, watcher = yield* tap
    const first = yield* host.admit(), second = yield* host.admit()
    yield* first.serve(amber.there)
    yield* second.serve(aqua.there)
    yield* host.serve(null, watcher.there)
    const drive = (x: number) =>
      Effect.orDie(host.advance({ [first.player]: steering(x), [second.player]: steering(-x) }))
    for (let i = 0; i < 90; i++) yield* drive(1)
    // The same member on a new connection hears the match from the start again, and still only its own part of it.
    const again = yield* tap
    yield* host.serve(first.player, again.there)
    for (let i = 0; i < 40; i++) yield* drive(-1)
    const committed = host.session.confirmed
    return { host, amber, aqua, watcher, again, first, second, committed }
  })

/**
 * Words that only the authority spells: the classes of the reef's own nodes, their state, the seed a peer could replay the
 * survey with, and the frames of every member. A packet of a projection carries none of them, whichever member it was made
 * for.
 */
const authorityOnly = ["LanternReef", "Specimen", "Pilots", "cells", "random", "checkpoint", "frames", "maxPrediction"]

/** A page that shows the chart and sends its steering back, with the room on the other end of an in-process pair. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.fnUntraced(function*({ mirrored = false }: { readonly mirrored?: boolean }) {
    const reef = yield* Session.add("Reef", Session.replica(ChartView, { room, seats: 1, lead: 2 }),
      mirrored ? { input: Effect.succeed(Input.map(Dive, ({ X }) => ({ X: -X }))) } : {})
    return { reef, chart: Effect.map(reef.model, Option.getOrUndefined) }
  })
}) {}
/** A page that wants no station in the match, which is what the room is asked for. */
class Watch extends Node.Service<Watch>()("Watch", {
  make: Effect.fnUntraced(function*() {
    const reef = yield* Session.add("Reef", Session.replica(ChartView, { room, seats: 0 }))
    return { reef, chart: Effect.map(reef.model, Option.getOrUndefined) }
  })
}) {}
const DeckView = Browser.node(Deck, h => h.div())
const WatchView = Browser.node(Watch, h => h.div())

function reefRoom() {
  const served: { current?: SessionHost.Host; asked?: number; readonly frames: number[] } = { frames: [] }
  const layer = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
    join: (_, options) =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* SessionHost.host(Session.online(ReefGame, { room, seats: 1 }), {
          match: room, signature, authority: "reef", maxPlayers: 2, replication: survey
        })
        served.asked = options.seats
        served.current = host
        // A page that asked for no station is served without one.
        const seat = options.seats === 0 ? undefined : yield* Effect.orDie(host.admit())
        yield* seat === undefined ? host.serve(null, there) : seat.serve(there)
        const connection: Transport.Connection = {
          ...here,
          send: packet => {
            const { _tag, tick } = JSON.parse(packet) as { readonly _tag: string; readonly tick: number }
            if (_tag === "Input") served.frames.push(tick)
            return here.send(packet)
          }
        }
        return { connection, member: seat?.player ?? null, signature }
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
const sub = (chart: Chart | undefined) => chart!.entities.find(row => row.value._tag === "Sub")!.value.x

describe("a replicated peer", () => {
  it("is told its own part of the survey and nothing of another member's", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* wholeMatch(true)
      const { amber, aqua, watcher, again, first, second } = match
      for (const [who, seen] of [["amber", amber.seen], ["aqua", aqua.seen], ["watcher", watcher.seen],
        ["again", again.seen]] as const) {
        expect(seen.length, who).toBeGreaterThan(0)
        for (const packet of seen) {
          for (const word of authorityOnly) expect(packet, `${who} was told ${word}`).not.toContain(word)
          // Only the two frames a projection sends, so the checkpoint and the commits of the game are not among them.
          expect(["Full", "Delta"], who).toContain((JSON.parse(packet) as { _tag: string })._tag)
        }
      }

      // Every packet decodes under the receiver of the member it was made for, and under no other member's.
      const reader = (player: string | null) =>
        Replica.receiver(ChartView, { player, match: room, signature, history: 4 })
      for (const [player, seen] of [[first.player, amber.seen], [second.player, aqua.seen],
        [null, watcher.seen], [first.player, again.seen]] as const) {
        const mine = reader(player)
        for (const packet of seen) expect(() => mine.receive(packet)).not.toThrow()
        const view = mine.latest!
        expect(view.player).toBe(player)
        // The order a pilot is working on is its own, and a spectator is sent no order at all.
        expect(view.owner === undefined).toBe(player === null)
        if (player !== null) expect(view.owner!.count).toBeLessThan(5)
        // No row of the chart carries a field of the private model.
        for (const row of view.entities) {
          expect(Object.keys(row.value).some(key => key === "target" || key === "count")).toBe(false)
        }
      }
      // A packet made for one member is refused by another's receiver, so a peer cannot read a neighbour's stream.
      const stranger = reader(second.player)
      expect(() => stranger.receive(amber.seen[0]!)).toThrow()
    }))), 20_000)

  it("would be told the whole game if the projection were bypassed", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* wholeMatch(false)
      const packets = match.amber.seen.join("\n")
      // This is what `SessionHost.serve` sends without a projection, and what the test above proves never happens:
      // the whole reef in the start packet, and every member's frames after it.
      for (const word of authorityOnly) expect(packets).toContain(word)
      expect(JSON.parse(match.amber.seen[0]!)._tag).toBe("Start")
      expect(() =>
        Replica.receiver(ChartView, { player: match.first.player, match: room, signature })
          .receive(match.amber.seen[0]!)
      ).toThrow()
    }))), 20_000)

  it("shows the chart its member was sent, and its steering reaches the authority", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { actions: [Dive], seats: 1 })
      const status = Effect.map(story.read(deck => deck.reef.link), link => link.status), chart = story.read(deck => deck.chart)
      yield* story.tick()
      // The room has not answered inside the first tick, so there is no chart yet.
      expect(yield* status).toBe("connecting")
      expect(yield* chart).toBeUndefined()

      yield* reef.answer(story)
      expect(yield* status).toBe("live")
      const first = yield* chart
      expect(first?.player).toBe("0")
      expect(reef.served.asked).toBe(1)
      // The session holds this machine's station in the match.
      expect(yield* story.read(deck => deck.reef.seats)).toEqual([{ seat: 0, player: "0" }])
      // Its own submarine and the specimens inside its sonar, and no site the ring does not reach.
      expect(first!.entities.filter(row => row.value._tag === "Sub").length).toBe(1)
      expect(first!.entities.filter(row => row.value._tag === "Find").length).toBeGreaterThan(0)
      expect(first!.owner?.target).toBe("Starfish")

      // The frames of this machine travel to the authority, which is the only end that moves the submarine.
      const started = sub(first)
      yield* story.hold(0, Dive.X, 1)
      yield* reef.play(story, 24)
      expect(sub(yield* chart)).toBeGreaterThan(started)
      // This machine runs no game, so there is no pilot on it to ask.
      expect(yield* story.look(Pilot, pilot => pilot.player)).toBeUndefined()
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends its steering as the page maps it", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { actions: [Dive], seats: 1, props: { mirrored: true } })
      const chart = story.read(deck => deck.chart)
      yield* story.tick()
      yield* reef.answer(story)
      const started = sub(yield* chart)
      yield* story.hold(0, Dive.X, 1)
      yield* reef.play(story, 24)
      expect(sub(yield* chart)).toBeLessThan(started)
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends a frame for every tick after its first view, because the authority waits for each of them", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { actions: [Dive], seats: 1 })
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
      const story = yield* Story.run(WatchView, { actions: [Dive], seats: 1 })
      yield* story.tick()
      yield* reef.answer(story)
      expect(reef.served.asked).toBe(0)
      const chart = yield* story.read(watch => watch.chart)
      expect(chart?.player).toBe(null)
      // A spectator is sent no order, and holds no station in the match it is watching.
      expect(chart?.owner).toBeUndefined()
      expect(chart!.entities.every(row => row.value._tag === "Sub")).toBe(true)
      expect(yield* story.read(watch => watch.reef.seats)).toEqual([])
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)
})

/** A card table: a hand is private to its player, and only the page can play a card or clear the table. */
const Cards = Input.actions("Cards", {
  Play: Input.choice({ card: Schema.Int }), Clear: Input.button(), Whisper: Input.choice({ text: Schema.String }),
  Fan: Input.axis([Input.wheel("y")])
})
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const cards = yield* Node.state<readonly number[]>([1, 2, 3]), fanned = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Cards.Play, player), ({ card }) => cards.update(all => all.filter(it => it !== card)))
    yield* Node.process(Effect.gen(function*() {
      const { Fan } = yield* Node.input(Cards, player)
      yield* fanned.update(n => n + Fan)
    }))
    return { player, cards: cards.get, fanned: fanned.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*() {
    const cleared = yield* Node.state(0), hands = yield* Node.group("Hands", Hand)
    yield* Node.connect(Node.joined, player => hands.spawn({ player }))
    yield* Node.connect(Node.left, left => hands.free(({ player }) => player === left))
    yield* Node.connect(Node.pressed(Cards.Clear), () => cleared.update(n => n + 1))
    return { cleared: cleared.get, hand: (player: string) => Effect.map(hands.all, all => all.find(it => it.player === player)) }
  })
}) {}
const TableGame = Node.simulation(Table, { input: [Cards] })
/** The cards of one player, and none for a player without a hand. */
const cardsOf = (player: string) => Effect.fnUntraced(function*({ hand }: Context.Service.Shape<typeof Table>) {
  const mine = yield* hand(player)
  return mine ? yield* mine.cards : []
})
const Felt = Replica.define({
  name: "Felt", version: 1, input: { Play: Cards.Play }, shared: Schema.Int, owner: Schema.Array(Schema.Int)
})
const dealt = Felt.project(TableGame, {
  shared: ({ read }) => read(table => table.cleared), owner: ({ read }, { member }) => read(cardsOf(member))
})
class Seat extends Node.Service<Seat>()("Seat", {
  make: () => Effect.map(Session.add("Table", Session.replica(Felt, { room: "table", lead: 2 })), table => ({ table }))
}) {}
const SeatView = Browser.node(Seat, h => h.div(
  h.button.attr("id", "play").on("click", Cards.Play({ card: 2 })).children("Play"),
  h.button.attr("id", "clear").on("click", Cards.Clear).children("Clear")
))

/** A page at the table, and the host on the other end of an in-process pair. */
const seated = Effect.gen(function*() {
  const wire = { match: "table", signature: "table/1" }
  const host = yield* SessionHost.host(Session.online(TableGame, { room: "table", seats: 2 }), {
    ...wire, authority: "table", confirmationDelay: 1, replication: dealt
  })
  /** Every packet this machine sent. */
  const packets: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair()
      const seat = yield* Effect.orDie(host.admit({ player: "1" }))
      yield* seat.serve(there)
      const send: typeof here.send = packet => {
        packets.push(packet)
        return here.send(packet)
      }
      return { connection: { ...here, send }, member: seat.player, signature: wire.signature }
    })
  }))
  const story = yield* Effect.provide(Story.run(SeatView, { actions: [], seats: 1 }), layer)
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
      yield* story.click(Seat, Cards.Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(hand("1")).toEqual([1, 3])
      expect(hand("0")).toEqual([1, 2, 3])
      expect((yield* story.read(seat => seat.table.model)).pipe(Option.map(felt => felt.owner))).toEqual(Option.some([1, 3]))
    }))))

  it("sends the authority no choice its contract does not list", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, tick, packets } = yield* seated
      yield* story.click(Seat, Cards.Whisper({ text: "a secret" }))
      yield* story.click(Seat, Cards.Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(packets.join()).toContain(Cards.Play.id)
      expect(packets.join()).not.toMatch(/Whisper|a secret/)
    }))))

  it("reaches the table everyone shares once, and is not lost while the peer holds", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, story, tick } = yield* seated
      // The host stands still, so this peer runs out of ticks it may speak for and has to hold.
      for (let i = 0; i < 6; i++) yield* story.tick()
      yield* story.click(Seat, Cards.Clear)
      for (let i = 0; i < 3; i++) yield* story.tick()
      for (let i = 0; i < 8; i++) yield* tick
      expect(host.session.confirmed.game.read(table => table.cleared)).toBe(1)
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
        const deck = yield* Deck.add("Deck", {}), tick = Effect.map(deck.chart, chart => chart?.tick ?? 0)
        yield* Canvas.paint(() => Effect.map(Node.between(tick), tick => (drawn.push(tick), null)))
        return { tick }
      })
    }) {}
    const Chart = Browser.surface(Plot, { size: [10, 10] })
    const story = yield* Story.run(Chart, { actions: [Dive], seats: 1 })
    const at = story.read(plot => plot.tick)
    /** The tick of the chart as it is drawn, this far from the last tick of the page to the newest. */
    const seen = (alpha: number) => {
      story.paint(Chart, { alpha })
      return drawn.at(-1)
    }
    yield* story.tick()
    yield* Effect.sleep("30 millis")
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
