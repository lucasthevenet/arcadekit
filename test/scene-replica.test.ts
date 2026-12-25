/**
 * What a replicated peer is told. The authority runs the survey and every connection is served a projection made for
 * its own member, so the test reads every packet each connection receives over a whole match, including the first one
 * and a reconnect's, and asks whether anything private to another member is in any of them.
 */
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Player, Scene, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import type { AnyPanel } from "../packages/arcadekit/src/internal/kernel/paint.js"
import { Chart, ChartView, Dive, Pilot, ReefLogic, room, signature, survey } from "./fixtures/replication/replication.ts"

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
const survey_ = (replicated: boolean) =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(Session.online(ReefLogic, { room, seats: 1 }), {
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
 * Words that only the tree spells: the reef's own model, the seed a peer could replay the survey with, and the frames
 * of every member. A packet of a projection carries none of them, whichever member it was made for.
 */
const authorityOnly = ["sites", "ready", "checkpoint", "frames", "maxPrediction", "mounted", "opener"]

/** A tree that shows the chart and sends its steering back, with the room on the other end of an in-process pair. */
const Deck = Scene.local({ name: "Deck", model: Schema.Struct({}) })
const DeckLogic = Deck.logic({
  uses: [Scene.optional(Chart.contract)],
  init: () => ({}),
  children: () => ({ reef: Session.replica(Chart, { room, seats: 1, lead: 2 }) })
})
const Watch = Scene.local({ name: "Watch", model: Schema.Struct({}) })
const WatchLogic = Watch.logic({
  uses: [Scene.optional(Chart.contract)],
  init: () => ({}),
  // A tree that wants no station in the match, which is what the room is asked for.
  children: () => ({ reef: Session.replica(Chart, { room, seats: 0 }) })
})
const ChartScreen = Browser.scene(Chart).make({
  // `h.seats` inside a replicated session is this machine's own station, as it is inside an online one.
  view: (h, chart) =>
    h.p.attr("id", "chart").children(
      `${chart.entities.length}:${h.seats.map(({ seat, player }) => seat + ":" + player).join(",")}`
    )
})
const DeckView = Browser.scene(DeckLogic).make({
  view: h => h.div(
    h.p.attr("id", "link").children(`${h.links.reef?.status ?? "none"}:${h.links.reef?.member ?? "-"}`),
    h.children.reef(ChartScreen)
  )
})
const WatchView = Browser.scene(WatchLogic).make({ view: h => h.div(h.children.reef(ChartScreen)) })

function reefRoom() {
  const served: { current?: SessionHost.Host; asked?: number; readonly frames: number[] } = { frames: [] }
  const layer = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
    join: (_, options) =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* SessionHost.host(Session.online(ReefLogic, { room, seats: 1 }), {
          match: room, signature, authority: "reef", maxPlayers: 2, replication: survey
        })
        served.asked = options.seats
        served.current = host
        // A tree that asked for no station is served without one, exactly as a page that asked to watch is.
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
  return { layer, advance, served }
}

describe("a replicated peer", () => {
  it("is told its own part of the survey and nothing of another member's", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* survey_(true)
      const { amber, aqua, watcher, again, first, second } = match
      for (const [who, seen] of [["amber", amber.seen], ["aqua", aqua.seen], ["watcher", watcher.seen],
        ["again", again.seen]] as const) {
        expect(seen.length, who).toBeGreaterThan(0)
        for (const packet of seen) {
          for (const word of authorityOnly) expect(packet, `${who} was told ${word}`).not.toContain(word)
          // Only the two frames a projection sends, so the checkpoint and the commits of the tree are not among them.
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

  it("would be told the whole tree if the projection were bypassed", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const match = yield* survey_(false)
      const packets = match.amber.seen.join("\n")
      // This is what `SessionHost.serve` sends without a projection, and what the test above proves never happens:
      // the reef's whole model in the start packet, and every member's frames after it.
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
      yield* story.tick()
      // The room has not answered inside the first tick, so there is no chart yet.
      expect((yield* story.view(Deck))?.links.get("reef")?.status).toBe("connecting")
      expect(yield* story.model(Chart.contract)).toBeUndefined()

      yield* Effect.sleep("30 millis")
      // The authority confirms its first ticks with this member neutral, because a peer with no view has no tick yet.
      for (let i = 0; i < 4; i++) yield* reef.advance
      yield* Effect.sleep("20 millis")
      yield* story.tick()
      expect((yield* story.view(Deck))?.links.get("reef")?.status).toBe("live")
      const first = yield* story.model(Chart.contract)
      expect(first?.player).toBe("0")
      expect(reef.served.asked).toBe(1)
      // The node is this machine's station in the match, so its own view is given that station.
      expect((yield* story.view(Chart.contract))?.seats).toEqual([{ seat: 0, player: "0" }])
      // Its own submarine and the specimens inside its sonar, and no site the ring does not reach.
      expect(first!.entities.filter(row => row.value._tag === "Sub").length).toBe(1)
      expect(first!.entities.filter(row => row.value._tag === "Find").length).toBeGreaterThan(0)
      expect(first!.owner?.target).toBe("Starfish")

      // The frames of this machine travel to the authority, which is the only end that moves the submarine.
      const started = (yield* story.model(Chart.contract))!.entities.find(row => row.value._tag === "Sub")!.value
      yield* story.hold(0, Dive.X, 1)
      for (let i = 0; i < 24; i++) {
        yield* story.tick()
        yield* reef.advance
      }
      yield* story.tick()
      const moved = (yield* story.model(Chart.contract))!.entities.find(row => row.value._tag === "Sub")!.value
      expect(moved.x).toBeGreaterThan(started.x)
      expect(yield* story.model(Pilot, Player.Id.make("0"))).toBeUndefined()
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends its steering as the tree maps it", () => {
    const reef = reefRoom()
    const MirroredLogic = Deck.logic({
      init: () => ({}),
      children: () => ({
        reef: Session.replica(Chart, { room, seats: 1, lead: 2, input: Input.map(Dive, ({ X }) => ({ X: -X })) })
      })
    })
    const Mirrored = Browser.scene(MirroredLogic).make({ view: h => h.div(h.children.reef(ChartScreen)) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Mirrored, { actions: [Dive], seats: 1 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      for (let i = 0; i < 4; i++) yield* reef.advance
      yield* Effect.sleep("20 millis")
      yield* story.tick()
      const sub = Effect.map(story.model(Chart.contract), chart =>
        chart!.entities.find(row => row.value._tag === "Sub")!.value.x)
      const started = yield* sub
      yield* story.hold(0, Dive.X, 1)
      for (let i = 0; i < 24; i++) {
        yield* story.tick()
        yield* reef.advance
      }
      yield* story.tick()
      expect(yield* sub).toBeLessThan(started)
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("sends a frame for every tick after its first view, because the authority waits for each of them", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DeckView, { actions: [Dive], seats: 1 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      for (let i = 0; i < 4; i++) yield* reef.advance
      yield* Effect.sleep("20 millis")
      yield* story.tick(2)
      const { frames } = reef.served
      // A view tells of a confirmed tick, and the very next one is the first this machine can still play.
      expect(frames[0]).toBe(reef.served.current!.session.confirmed.tick + 1)
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        yield* reef.advance
      }
      expect(frames.length).toBeGreaterThan(6)
      expect(frames).toEqual(frames.map((_, i) => frames[0]! + i))
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)

  it("asks the room for no station when it only wants to watch", () => {
    const reef = reefRoom()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(WatchView, { actions: [Dive], seats: 1 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      for (let i = 0; i < 4; i++) yield* reef.advance
      yield* Effect.sleep("20 millis")
      yield* story.tick()
      expect(reef.served.asked).toBe(0)
      const chart = yield* story.model(Chart.contract)
      expect(chart?.player).toBe(null)
      // A spectator is sent no order, and holds no station in the match it is watching.
      expect(chart?.owner).toBeUndefined()
      expect(chart!.entities.every(row => row.value._tag === "Sub")).toBe(true)
      expect((yield* story.view(Chart.contract))?.seats).toEqual([])
    })).pipe(Effect.provide(reef.layer)))
  }, 20_000)
})

/** A card table: a hand is private to its player, and only the page can play a card or clear the table. */
const Cards = Input.actions("Cards", {
  Play: Input.choice({ card: Schema.Int }), Clear: Input.button(), Whisper: Input.choice({ text: Schema.String }),
  Fan: Input.axis([Input.wheel("y")])
})
const Hand = Scene.simulation({
  name: "Hand", key: Player.Id, model: Schema.Struct({ cards: Schema.Array(Schema.Int) }), input: { Play: Cards.Play }
})
const Table = Scene.simulation({
  name: "Table", model: Schema.Struct({ cleared: Schema.Int, fanned: Schema.Finite }),
  input: { Clear: Cards.Clear, Fan: Cards.Fan }
})
const HandLogic = Hand.logic({
  init: () => ({ cards: [1, 2, 3] }),
  on: { Play: ($, { card }) => $.evolve({ cards: all => all.filter(it => it !== card) }) }
})
const TableLogic = Table.logic({
  children: ({ players }) => ({ hands: players.map(key => Scene.child(HandLogic, { key })) }),
  init: () => ({ cleared: 0, fanned: 0 }),
  on: { Clear: $ => $.evolve({ cleared: n => n + 1 }) },
  step: $ => $.evolve({ fanned: n => n + $.input.Fan })
})
const Mine = Schema.Array(Schema.Int)
const TableView = Replica.define({
  name: "Felt", version: 1, input: { Play: Cards.Play }, shared: Schema.Int, owner: Mine
})
const dealt = TableView.project(TableLogic, {
  shared: $ => $.model.cleared, owner: ($, { member }) => $.get(Hand, member)?.cards ?? []
})
const Seat = Scene.local({ name: "Seat" })
const SeatLogic = Seat.logic({ children: () => ({ table: Session.replica(TableView.scene, { room: "table", lead: 2 }) }) })
const Felt = Browser.scene(TableView.scene).make({
  view: h => h.div(
    h.button.attr("id", "play").on("click", Cards.Play({ card: 2 })).children("Play"),
    h.button.attr("id", "clear").on("click", Cards.Clear).children("Clear")
  )
})
const SeatView = Browser.scene(SeatLogic).make({ view: h => h.div(h.children.table(Felt)) })

/** A tree at the table, and the host on the other end of an in-process pair. */
const seated = Effect.gen(function*() {
  const wire = { match: "table", signature: "table/1" }
  const host = yield* SessionHost.host(Session.online(TableLogic, { room: "table", seats: 2 }), {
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
  const hand = (player: string) => Session.at(host.session.confirmed).model(Hand, Player.Id.make(player))?.cards
  return { host, story, tick, hand, packets }
})

describe("a click in the view of a replicated peer", () => {
  it("reaches the scene its player owns and nobody else's", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, tick, hand } = yield* seated
      yield* story.click(TableView.scene.contract, Cards.Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(hand("1")).toEqual([1, 3])
      expect(hand("0")).toEqual([1, 2, 3])
      expect((yield* story.model(TableView.scene.contract))?.owner).toEqual([1, 3])
    }))))

  it("sends the authority no choice its contract does not list", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { story, tick, packets } = yield* seated
      yield* story.click(TableView.scene.contract, Cards.Whisper({ text: "a secret" }))
      yield* story.click(TableView.scene.contract, Cards.Play({ card: 2 }))
      for (let i = 0; i < 4; i++) yield* tick
      expect(packets.join()).toContain(Cards.Play.id)
      expect(packets.join()).not.toMatch(/Whisper|a secret/)
    }))))

  it("reaches a shared scene once, and is not lost while the peer holds", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, story, tick } = yield* seated
      // The host stands still, so this peer runs out of ticks it may speak for and has to hold.
      for (let i = 0; i < 6; i++) yield* story.tick()
      yield* story.click(TableView.scene.contract, Cards.Clear)
      for (let i = 0; i < 3; i++) yield* story.tick()
      for (let i = 0; i < 8; i++) yield* tick
      expect(Session.at(host.session.confirmed).model(Table)?.cleared).toBe(1)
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
    expect(Session.at(host.session.confirmed).model(Table)?.fanned).toBe(9)
  }))))

it("holds still on a tick that brought no news instead of moving again", () => {
  const reef = reefRoom()
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(DeckView, { actions: [Dive], seats: 1 })
    yield* story.tick()
    yield* Effect.sleep("30 millis")
    const at = Effect.map(story.view(Chart.contract), seen => ({
      now: (seen?.model as { tick: number } | undefined)?.tick ?? 0,
      before: (seen?.previous as { tick: number } | undefined)?.tick ?? 0
    }))
    // A view is one tick of the authority at least, so play until a tick of the tree brings one.
    let moved = yield* at
    for (let i = 0; i < 60 && (moved.before === 0 || moved.before === moved.now); i++) {
      yield* reef.advance
      yield* Effect.sleep(1)
      yield* story.tick()
      moved = yield* at
    }
    expect(moved.before).toBeLessThan(moved.now)
    expect(moved.before).toBeGreaterThan(0)
    // The page around the chart blends the same two views.
    let drawn: number | undefined
    const page = Canvas.scene(DeckLogic).make({
      size: [10, 10], view: h => (drawn = h.lerp(Chart.contract, chart => chart.tick), null)
    }) as unknown as AnyPanel
    const halfway = Effect.map(story.view(Deck), seen => {
      void page.paint(seen!, { alpha: 0.5, dropped: 0, backlog: 0 }, [10, 10], { surface: seen! })
      return drawn
    })
    expect(yield* halfway).toBe((moved.before + moved.now) / 2)
    // Nothing arrives before the next tick, so there is nothing to move between.
    yield* story.tick()
    expect(yield* at).toEqual({ now: moved.now, before: moved.now })
    expect(yield* halfway).toBe(moved.now)
  })).pipe(Effect.provide(reef.layer)))
}, 20_000)
