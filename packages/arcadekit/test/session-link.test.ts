/**
 * The link between a page and its room: leaving it, joining it again, pacing against the host's clock, and what the
 * authority does about a member it stops hearing from.
 *
 * `session-online.test.ts` covers a link that works. This file covers the lifetimes and the clocks around it.
 */
import { Cause, Deferred, Effect, Exit, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { Story, TestNetwork } from "arcadekit/testing"
import { read } from "./frames.ts"
import { joinHost, many, openHost, shared } from "./hosting.ts"

class Bumped extends Message.make("Bumped", { at: Schema.Int }) {}

const Pad = Input.actions("Link", {
  Go: Input.button(), Zoom: Input.axis()
})
const PadKeys = Input.bind(Pad, { Go: [Input.key("KeyG")], Zoom: [Input.wheel("y")] })
class Wave extends Message.player("Link.Wave", { by: Schema.Int }) {}
class Write extends Message.player("Note.Write", { text: Schema.String }) {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*() {
    const ticks = yield* Node.state(0), taps = yield* Node.state(0), zoom = yield* Node.state(0)
    yield* Node.connect(Player.anyone.told(Wave), ({ data }) => taps.update(n => n + data.by))
    yield* Node.connect(Player.anyone.pressed(Pad.Go), Effect.fnUntraced(function*() {
      yield* taps.update(n => n + 1)
      yield* Node.announce(new Bumped({ at: yield* ticks.get }))
    }))
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      for (const { id: player } of yield* Player.all) {
        const { Zoom } = yield* Player.of(player).read(Pad)
        yield* zoom.update(n => n + Zoom)
      }
    }))
    return { ticks: ticks.get, taps: taps.get, zoom: zoom.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], accepts: [Wave], emits: [Bumped] })

/** What only the authority of a match says, as a policy would. */
class Fined extends Message.authority("Fined", { by: Schema.Int }) {}
class Court extends Node.Service<Court>()("Court", {
  make: Effect.fnUntraced(function*() {
    const fines = yield* Node.state(0), waves = yield* Node.state(0)
    yield* Node.connect(Player.anyone.told(Wave), ({ data }) => waves.update(n => n + data.by))
    yield* Node.connect(Node.told(Fined), ({ by }) => fines.update(n => n + by))
    return { counted: Effect.all({ fines: fines.get, waves: waves.get }) }
  })
}) {}
const CourtGame = Node.simulation(Court, { accepts: [Wave, Fined] })

/** The match comes and goes with this node, and the lobby around it stays. */
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*({ seat }: { readonly seat: number }) {
    return { match: yield* Session.add("Race", RaceGame, { at: Session.room("harbor"), playing: Effect.succeed([Seat.Id.make(seat)]) }) }
  })
}) {}
class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*({ seat = 0 }: { readonly seat?: number }) {
    const heard = yield* Node.state<readonly number[]>([])
    const tables = yield* Node.group("Tables", Table, ({ match }) =>
      Node.connect(match.heard(Bumped), ({ at }) => heard.update(all => [...all, at])))
    yield* tables.spawn({ seat })
    return {
      heard: heard.get,
      open: Effect.asVoid(tables.spawn({ seat })), close: tables.free()
    }
  })
}) {}
const RaceView = Browser.node(Race, Effect.fnUntraced(function*(h, race) {
  return h.p.children(`${yield* race.ticks}/${yield* race.taps}`)
}))
const TableView = Browser.node(Table, (h, { match }) => h.div(h.session(match, RaceView)))
const LobbyView = Browser.node(Lobby, h => h.div(...h.nodes(TableView)))

const plan = many(RaceGame, { room: "harbor", seats: 2 })
const hosting = openHost(plan)
type Host = Effect.Success<typeof hosting>
const own = { controls: [PadKeys] }
const seated = (seats: 1 | 2, seat = 0) =>
  Story.run(LobbyView, { props: { seat } }).pipe(Effect.provide(seats === 1 ? Input.layerSeats([own]) : Input.layerSeats([own, own])))
const playing = seated(1)
type Page = Effect.Success<typeof playing>

const link = (story: Page) => story.look(Table, ({ match }) => match.link)
const status = (story: Page) => Effect.map(link(story), now => now?.status)
/** What the page is shown of the race, as it predicts it. */
const raced = (story: Page) => story.look(Race, race => Effect.all({ ticks: race.ticks, taps: race.taps, zoom: race.zoom }))
const zoomed = ({ session }: Host) => session.read(race => race.zoom)
const taps = ({ session }: Host) => session.read(race => race.taps)

interface Room {
  readonly layer: Layer.Layer<Session.Transport>
  /** How many times the page asked the room for a link, and how many of those links have been released. */
  readonly asked: () => number
  readonly left: () => number
  readonly host: () => Host | undefined
  /** Every packet the page sent. */
  readonly packets: readonly string[]
  /** Break the link from the room's side, the way a socket drops. */
  readonly cut: Effect.Effect<void>
}

/**
 * A room that hands one end of an in-process pair to the page and hosts the other, counting the links it hands out
 * and releases. `answer` delays the answer, which is how a node can end while its join is still pending.
 */
function room(options: {
  readonly answer?: Effect.Effect<void>
} = {}): Room {
  const counts = { asked: 0, left: 0 }
  const packets: string[] = []
  let served: Host | undefined
  let mine: Transport.Connection | undefined
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () =>
      Effect.gen(function*() {
        counts.asked++
        yield* Effect.addFinalizer(() => Effect.sync(() => { counts.left++ }))
        if (options.answer) yield* options.answer
        const [here, there] = yield* Transport.pair()
        const host = yield* hosting
        yield* host.meet("0", there)
        served = host
        mine = there
        const send: typeof here.send = packet => {
          packets.push(String(packet))
          return here.send(packet)
        }
        return { ...here, send }
      })
  }))
  return {
    layer,
    packets,
    asked: () => counts.asked,
    left: () => counts.left,
    host: () => served,
    cut: Effect.suspend(() => mine === undefined ? Effect.void : mine.close)
  }
}

/** Tick the page until the condition holds. A room answers out of tick, so nothing here sleeps a fixed time. */
const until = (story: Page, holds: () => boolean) =>
  Effect.gen(function*() {
    for (let at = 0; at < 400 && !holds(); at++) {
      yield* story.tick()
      yield* Effect.sleep("2 millis")
    }
    expect(holds()).toBe(true)
  })

/** Tick until the room has answered and the page holds a live link. */
const connected = (story: Page) =>
  Effect.gen(function*() {
    for (let i = 0; i < 400 && (yield* status(story)) !== "live"; i++) {
      yield* story.tick()
      yield* Effect.sleep("2 millis")
    }
    expect(yield* status(story)).toBe("live")
  })

/** One confirmed tick of the match as the room sees it: the other member idles. */
const beat = (at: Room, times = 1) =>
  Effect.forEach(Array.from({ length: times }), () =>
    Effect.suspend(() =>
      at.host() === undefined ? Effect.void : Effect.orDie(at.host()!.advance({ "1": Input.neutral }))
    ), { discard: true })

describe("a page that holds a link", () => {
  it("leaves the room when the node that holds the session ends", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      expect(yield* status(story)).toBe("live")
      expect(harbor.left()).toBe(0)

      yield* story.click(Lobby, lobby => lobby.close)
      yield* until(story, () => harbor.left() === 1)
      // The join owns a scope of its own, so ending the node releases that link and nothing else.
      expect(harbor.asked()).toBe(1)
      expect(harbor.left()).toBe(1)
      expect(yield* raced(story)).toBeUndefined()
      expect(yield* link(story)).toBeUndefined()
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("sends the room the messages that the game accepts, and no other", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      yield* story.click(Lobby, new Write({ text: "a secret" }))
      yield* story.click(Race, new Wave({ by: 3 }))
      yield* story.tick(2)
      expect((yield* raced(story))?.taps).toBe(3)
      expect(harbor.packets.join()).toContain(Wave.tag)
      expect(harbor.packets.join()).not.toMatch(/Note\.Write|a secret/)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("takes a click in the match as one of the station that plays its member", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* seated(2, 1)
      yield* connected(story)
      expect(yield* story.look(Table, ({ match }) => match.mine)).toEqual([{ seat: 1, player: { id: "0", slot: 0 } }])
      yield* story.click(Race, Pad.Go)
      yield* story.tick(2)
      expect((yield* raced(story))?.taps).toBe(1)
      // The other station of this machine plays nobody in this match.
      yield* story.press(0, Pad.Go)
      for (let at = 0; at < 8; at++) {
        yield* beat(harbor)
        yield* story.tick()
      }
      expect((yield* raced(story))?.taps).toBe(1)
      yield* story.press(1, Pad.Go)
      expect((yield* raced(story))?.taps).toBe(2)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("closes the page's links when the page itself goes", () => {
    const harbor = room()
    return Effect.runPromise(Effect.gen(function*() {
      yield* Effect.scoped(Effect.gen(function*() {
        const story = yield* playing
        yield* connected(story)
        expect(harbor.left()).toBe(0)
      }))
      expect(harbor.left()).toBe(1)
    }).pipe(Effect.provide(harbor.layer)))
  })

  it("hands the page what the room confirmed before the link broke, and leaves the room", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      yield* story.press(0, Pad.Go)
      yield* story.tick()
      // The room confirms the press and says so, and the link breaks before the page ticks again.
      yield* beat(harbor, 4)
      yield* story.tick()
      yield* harbor.cut
      for (let at = 0; at < 6; at++) yield* story.tick()
      expect(yield* status(story)).toBe("lost")
      // What the room confirmed is a fact of the match, so a broken link does not take the message with it.
      expect(yield* story.read(lobby => lobby.heard)).toHaveLength(1)
      // Nothing is left to play on this link, so the room is told that this machine has gone, while the node lives on.
      yield* until(story, () => harbor.left() === 1)
      expect(yield* status(story)).toBe("lost")
      expect(harbor.asked()).toBe(1)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("joins once for a session that is closed and opened again while the first join is pending", () => {
    const gate = Deferred.makeUnsafe<void>()
    const harbor = room({ answer: Deferred.await(gate) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      // The room has been asked and holds its answer.
      yield* until(story, () => harbor.asked() === 1)
      // Closed and opened again before it answers: the first join belongs to a node that is gone.
      yield* story.click(Lobby, lobby => lobby.close)
      yield* until(story, () => harbor.left() === 1)
      yield* story.click(Lobby, lobby => lobby.open)
      yield* until(story, () => harbor.asked() === 2)
      yield* Deferred.succeed(gate, undefined)
      yield* connected(story)
      // The stale join never installed itself over the new one: one session, one link.
      expect(harbor.asked()).toBe(2)
      expect(harbor.left()).toBe(1)
      expect(yield* status(story)).toBe("live")
      expect(yield* raced(story)).toBeDefined()
    })).pipe(Effect.provide(harbor.layer)))
  })
})

describe("a page paced against its room", () => {
  it("keeps its match while its page is hidden and lets go of what it held", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      yield* story.hold(0, Pad.Go, true)
      for (let at = 0; at < 20; at++) {
        yield* story.tick()
        yield* beat(harbor)
      }
      // A hidden page gives the page no ticks at all, while the room goes on for five seconds.
      for (let at = 0; at < 300; at++) {
        yield* beat(harbor)
        yield* Effect.yieldNow
      }
      const held = harbor.host()!.session.line.confirmedInputs.at(-1)!.frames["0"]!
      // Nobody is at this station, so the room must not go on hearing the button it last held.
      expect(held.actions).toEqual({})
      yield* story.tick(2)
      expect(yield* status(story)).toBe("live")
      const ran = (yield* raced(story))?.ticks ?? 0
      expect(Math.abs(harbor.host()!.session.confirmed.tick - ran)).toBeLessThan(30)
    })).pipe(Effect.provide(harbor.layer)))
  })

  for (
    const [name, mine, theirs] of [
      ["faster than its host", 2, 1],
      ["slower than its host", 1, 2]
    ] as const
  ) {
    it(`stays within a bounded lead when its clock runs ${name}`, () => {
      const harbor = room()
      return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const story = yield* playing
        yield* connected(story)
        for (let at = 0; at < 200; at++) {
          yield* story.tick(mine)
          yield* beat(harbor, theirs)
        }
        expect(yield* status(story)).toBe("live")
        const ran = (yield* raced(story))?.ticks ?? 0
        // Without pacing one clock would simply run away from the other, by one tick per tick of the difference.
        expect(Math.abs(harbor.host()!.session.confirmed.tick - ran)).toBeLessThan(30)
      })).pipe(Effect.provide(harbor.layer)))
    })
  }

  it("loses no press on a tick it skips and repeats none on a tick it doubles", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      // Run the page far ahead of its host, so the pacer is skipping ticks, and tap once in the middle of it.
      yield* story.tick(8)
      yield* story.press(0, Pad.Go)
      yield* story.tick(8)
      for (let at = 0; at < 40; at++) {
        yield* beat(harbor)
        yield* story.tick()
      }
      // Exactly one press reached the simulation, and the room confirmed exactly one message for it.
      expect((yield* raced(story))?.taps).toBe(1)
      expect(yield* story.read(lobby => lobby.heard)).toHaveLength(1)

      // Now let the room run ahead, so the pacer is taking two session ticks per tick of the page, and tap again.
      for (let at = 0; at < 10; at++) {
        yield* beat(harbor, 3)
        yield* story.tick()
      }
      yield* story.press(0, Pad.Go)
      for (let at = 0; at < 40; at++) {
        yield* beat(harbor, 2)
        yield* story.tick()
      }
      // A doubled tick repeats the hold and not the press, so the second tap is one tap as well.
      expect((yield* raced(story))?.taps).toBe(2)
      expect(yield* story.read(lobby => lobby.heard)).toHaveLength(2)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("counts each notch of a wheel once, on the ticks it skips and on the ticks it doubles", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* playing
      yield* connected(story)
      const ran = Effect.map(raced(story), race => race!.ticks)
      let turned = 0
      /** Ticks of the page against ticks of its host. The wheel turns a notch in every third tick of the page. */
      const play = (times: number, mine: number, theirs: number) =>
        Effect.gen(function*() {
          for (let at = 0; at < times * mine; at++) {
            const notch = at % 3 === 0 ? 1 : 0
            turned += notch
            yield* story.hold(0, Pad.Zoom, notch)
            yield* story.tick()
            if (at % mine === mine - 1) yield* beat(harbor, theirs)
          }
        })
      const rest = Effect.gen(function*() {
        yield* story.hold(0, Pad.Zoom, 0)
        for (let at = 0; at < 40; at++) {
          yield* beat(harbor)
          yield* story.tick()
        }
      })

      const before = yield* ran
      yield* play(60, 2, 1)
      expect((yield* ran) - before).toBeLessThan(120)
      yield* rest
      expect(zoomed(harbor.host()!)).toBe(turned)

      const after = yield* ran
      yield* play(60, 1, 2)
      expect((yield* ran) - after).toBeGreaterThan(60)
      yield* rest
      expect(zoomed(harbor.host()!)).toBe(turned)
      expect((yield* raced(story))?.zoom).toBe(turned)
    })).pipe(Effect.provide(harbor.layer)))
  })
})

/** One sampled tick of the pad with `go` going down. */
const tap: Input.Frame = Object.freeze({
  actions: { [Pad.Go.id]: { held: true, pressed: true } }, groups: []
})

/** One sampled tick of the pad with its wheel turned this many notches. */
function notch(notches = 1): Input.Frame {
  const seat = Input.sampler({ controls: [PadKeys] })
  seat.wheel(0, 100 * notches)
  return seat.sample()
}

/** Whether a link still speaks for this player. A host forgets one that it gave up. */
const linked = (host: Host, player: string) => host.peers.some(peer => peer.player === player)

/** How many of the frames the room confirmed for member "0" carry a press. */
const pressed = (host: Host) =>
  host.session.line.confirmedInputs.filter(input =>
    Object.values(input.frames["0"]?.actions ?? {}).some(action =>
      typeof action === "object" && "pressed" in action && action.pressed)
  ).length

describe("the authority and a member it stops hearing", () => {
  const open = Effect.gen(function*() {
    const host = yield* openHost(plan)
    const [link, remote] = yield* Transport.pair()
    yield* host.serve("0", remote)
    const client = yield* joinHost(RaceGame, link, { match: "harbor" })
    return { host, client, link }
  })

  it.each([
    ["a peer that stalls", false],
    ["a peer whose connection has closed", true]
  ])("confirms past %s", (_name, cut) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host, link } = yield* open
      // Both members speak, so the match confirms at the pace of the slower one.
      for (let at = 0; at < 4; at++) {
        yield* client.advance(Input.neutral)
        yield* host.advance({ "1": Input.neutral })
      }
      const together = host.session.confirmed.tick
      expect(together).toBeGreaterThan(0)
      if (cut) yield* link.close
      // The peer says nothing from here on. The match must not stop for it.
      for (let at = 0; at < 20; at++) yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBeGreaterThan(together + 10)
    }))))

  it("holds a tick open for a frame that is only a little late", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host } = yield* open
      yield* client.advance(Input.neutral)
      yield* host.advance({ "1": Input.neutral })
      const before = host.session.confirmed.tick
      expect(before).toBeGreaterThan(0)
      // The host runs on while the peer says nothing, and still takes its frame for the oldest of these ticks.
      const { predicted } = client.session.progress()
      while (host.session.progress().predicted < predicted + 2) yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(predicted)
      yield* client.advance(Input.neutral)
      yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBeGreaterThan(predicted)
      expect(host.peers[0]!.heard).toBeGreaterThan(0)
    }))))

  it("drops a peer that sends nonsense and goes on with the match", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      yield* link.send("{ not a packet")
      for (let at = 0; at < 20; at++) yield* host.advance({ "1": Input.neutral })
      expect(linked(host, "0")).toBe(false)
      expect(host.session.confirmed.tick).toBeGreaterThan(10)
    }))))

  it("tells a peer it gave up, so that the page can join again", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, link } = yield* open
      yield* link.send("{ not a packet")
      const ended = yield* Effect.flip(Effect.timeout(Effect.forever(Effect.andThen(Effect.sleep(1), client.settle)), 2_000))
      expect(ended).toMatchObject({ _tag: "TransportFailure", reason: "closed" })
    }))))

  it("goes on at full pace while one peer's link takes nothing, and gives that link up", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(plan)
      let taken = 0, writing = false, closed = 0
      // It takes the start packet and then blocks inside its first commit.
      yield* host.serve("slow", {
        receive: Effect.never,
        send: () => Effect.suspend(() => {
          if (taken++ === 0) return Effect.void
          writing = true
          return Effect.ensuring(Effect.never, Effect.sync(() => { writing = false }))
        }),
        close: Effect.sync(() => { closed++ })
      })
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const client = yield* joinHost(RaceGame, link, { match: "harbor" })
      const tick = Effect.gen(function*() {
        yield* client.tick(Input.neutral)
        yield* host.advance({ "1": Input.neutral })
        yield* Effect.sleep(1)
        yield* client.settle
      })
      yield* Effect.timeout(Effect.andThen(tick, Effect.andThen(tick, tick)), 2_000)
      expect(writing).toBe(true)
      expect(host.peers[0]).toMatchObject({ live: true, queued: 2 })
      // As many commits wait for it as a host keeps, and then it is let go.
      yield* Effect.timeout(Effect.repeat(tick, { times: 64 }), 10_000)
      expect(host.peers.map(({ player }) => player)).toEqual(["0", "1"])
      // The last commit is still crossing the link when the host has moved on, and a loaded machine takes its time.
      while (client.session.confirmed.tick < host.session.confirmed.tick) {
        yield* Effect.sleep(1)
        yield* client.settle
      }
      expect({ writing, closed }).toEqual({ writing: false, closed: 1 })
    }))))

  it("gives up a peer that floods it, and counts afresh every tick", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(plan)
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const packet = host.wire.input("harbor", 1, { "0": Input.neutral })
      const send = (count: number) => Effect.repeat(link.send(packet), { times: count - 1 })
      // The host reads beside its clock, and on a busy machine it takes its time.
      const until = (done: () => boolean) => Effect.gen(function*() { while (!done()) yield* Effect.sleep(1) })
      yield* send(32)
      yield* until(() => host.peers[0]!.received === 32)
      yield* host.advance({ "1": Input.neutral })
      yield* send(32)
      yield* until(() => host.peers[0]!.received === 64)
      expect(host.peers[0]).toMatchObject({ live: true, received: 64 })
      yield* send(1)
      yield* until(() => !linked(host, "0"))
      yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(2)
    }))))

  it("stores no frame for a tick no honest peer could have reached", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      for (const at of [5, 100, 1_000, 1_000_000]) yield* link.send(host.wire.input("harbor", at, { "0": Input.neutral }))
      // The host reads beside its clock, so look only once it has taken all of them.
      while (host.peers[0]!.received < 4) yield* Effect.yieldNow
      expect(host.session.line.arrived(5)).toEqual(["0"])
      expect(host.session.line.arrived(100)).toEqual([])
      expect(host.session.line.arrived(1_000)).toEqual([])
      expect(host.session.line.arrived(1_000_000)).toEqual([])
      // The lead a peer is told to hold comes from this number, so a false claim must not reach it either.
      expect(host.peers[0]!.heard).toBe(5)
    }))))

  it("lets a tap and a message that came after their tick was confirmed happen in the next open tick, once", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
            const tap: Input.Frame = { actions: { "Link.Go": { held: true, pressed: true } }, groups: [] }
      const held = () => {
        const go = host.session.line.confirmedInputs.at(-1)?.frames["0"]?.actions["Link.Go"]
        return typeof go === "object" && "held" in go && go.held
      }
      const send = (tick: number, frame: Input.Frame) => link.send(host.wire.input("harbor", tick, { "0": frame }))
      const heard = (count: number) =>
        Effect.gen(function*() { while (host.peers[0]!.received < count) yield* Effect.yieldNow })
      yield* send(1, Input.neutral)
      yield* heard(1)
      yield* run(20)
      expect(host.session.confirmed.tick).toBeGreaterThan(10)
      // Two taps and a message, each late, and each delivered twice by the network.
      for (const _ of [1, 2]) {
        yield* send(3, tap)
        yield* send(4, Input.raise(tap, new Wave({ by: 10 })))
      }
      yield* heard(5)
      yield* run(1)
      expect(taps(host)).toBe(1)
      yield* run(1)
      expect(taps(host)).toBe(12)
      // The newest late frame says the button is down, so the host takes it as down.
      expect(held()).toBe(true)
      yield* send(3, tap)
      yield* heard(6)
      yield* run(20)
      expect(taps(host)).toBe(12)
      // The client has followed the match by itself since, and its newer frames let go of the button.
      expect(held()).toBe(false)
      while (client.session.confirmed.tick < host.session.confirmed.tick) {
        yield* Effect.yieldNow
        yield* client.settle
      }
      expect(client.session.checkpoint()).toBe(host.session.checkpoint())
    }))))

  it("repeats no notch of a wheel in the ticks it predicts for a member that went silent", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      yield* link.send(host.wire.input("harbor", 1, { "0": notch() }))
      while (host.peers[0]!.received < 1) yield* Effect.yieldNow
      yield* Effect.repeat(host.advance({ "1": Input.neutral }), { times: 19 })
      expect(host.session.confirmed.tick).toBeGreaterThan(10)
      expect(zoomed(host)).toBe(1)
    }))))

  it("counts a notch that came after its tick was confirmed once, in the next open tick", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(20)
      const late = host.wire.input("harbor", 3, { "0": notch() })
      // The network delivers it twice.
      yield* link.send(late)
      yield* link.send(late)
      while (host.peers[0]!.received < 2) yield* Effect.yieldNow
      yield* run(1)
      expect(zoomed(host)).toBe(1)
      yield* run(5)
      expect(zoomed(host)).toBe(1)
    }))))

  it("takes one step a tick of notches that come in together, until it has taken them all", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      const turn = (...ticks: readonly number[]) =>
        Effect.gen(function*() {
          const before = host.peers[0]!.received
          for (const tick of ticks) yield* link.send(host.wire.input("harbor", tick, { "0": notch() }))
          while (host.peers[0]!.received < before + ticks.length) yield* Effect.yieldNow
        })
      yield* run(20)
      // Three notches for ticks that are settled go into the next one, which has a notch of its own.
      const next = host.session.state.tick + 1
      yield* turn(3, 4, 5, next)
      const zooms: number[] = []
      for (let at = 0; at < 8; at++) {
        yield* run(1)
        zooms.push(zoomed(host))
        // The tick after it was guessed to be still. Its frame says that the wheel turned there as well.
        if (at === 1) yield* turn(next + 1)
      }
      expect(zooms).toEqual([1, 2, 3, 4, 5, 5, 5, 5])
      // The other machines are told what each tick took, so they need no rule of their own for the rest.
      while (client.session.confirmed.tick < host.session.confirmed.tick) {
        yield* Effect.yieldNow
        yield* client.settle
      }
      expect(client.session.checkpoint()).toBe(host.session.checkpoint())
    }))))

  it("takes one step of a turn from a frame at most, however far the frame says it went", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(20)
      const forged: Input.Frame = { ...notch(), actions: { [Pad.Zoom.id]: 1_000 } }
      for (const at of [3, host.session.state.tick + 1]) yield* link.send(host.wire.input("harbor", at, { "0": forged }))
      while (host.peers[0]!.received < 2) yield* Effect.yieldNow
      yield* run(10)
      expect(zoomed(host)).toBe(2)
    }))))

  it("holds an axis to its range, however far the frame says that it stands", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const stands = (at: number): Input.Frame => ({ ...Input.neutral, actions: { [Pad.Zoom.id]: at } })
      /** A wheel turned back and leaves the axis there, so the ticks that the host predicts go on from that. */
      const rests = (at: number): Input.Frame => ({ ...stands(-1), turned: { [Pad.Zoom.id]: at } })
      const zoomedBy = (frame: Input.Frame, ahead: number) => Effect.gen(function*() {
        const { host, link } = yield* open
        const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
        yield* run(20)
        yield* link.send(host.wire.input("harbor", host.session.confirmed.tick + ahead, { "0": frame }))
        while (host.peers[0]!.received < 1) yield* Effect.yieldNow
        yield* run(20)
        return zoomed(host)
      })
      // In time, and after its tick was confirmed.
      for (const ahead of [2, -2]) {
        for (const of of [stands, rests]) {
          for (const side of [1, -1]) {
            const honest = yield* zoomedBy(of(side), ahead)
            expect(Math.abs(honest)).toBeGreaterThan(5)
            expect(yield* zoomedBy(of(1_000 * side), ahead)).toBe(honest)
          }
        }
      }
    }))))

  it("counts late turns of the axes the game lists and of no other, so that a commit keeps its size", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(plan, { maxPlayers: 2 })
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(20)
      // Each frame is as large as a frame may be, and names other axes than the ones before it.
      for (let at = 1; at <= 12; at++) {
        const made = Array.from({ length: 1_500 }, (_, i) => `Forged.${at}.${i}`)
        yield* link.send(host.wire.input("harbor", at, { "0": {
          ...Input.neutral,
          actions: { ...Object.fromEntries(made.map(id => [id, 1])), [Pad.Zoom.id]: 1 },
          turned: { ...Object.fromEntries(made.map(id => [id, 0])), [Pad.Zoom.id]: 0 }
        } }))
      }
      while (host.peers[0]!.received < 12) yield* Effect.yieldNow
      yield* run(20)
      expect(zoomed(host)).toBe(12)
    }))))

  it("takes no message from a peer, and lets go of one that tries to send some", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const judged = many(CourtGame, { room: "court", seats: 3 })
      const host = yield* openHost(judged)
      const told = [{ tag: "Fined", body: { _tag: "Fined", by: 5 } }]
      const honest: object = JSON.parse(host.wire.input("court", 1, { "0": Input.raise(Input.neutral, new Wave({ by: 1 })) }))
      // A peer may write anything. Neither its frame nor its packet has a place for what the authority says.
      const packets = [honest, { ...honest, told }, { ...honest, frames: { "2": { ...Input.neutral, told } } }]
      for (const [i, packet] of packets.entries()) {
        const [link, remote] = yield* Transport.pair()
        yield* host.serve(`${i}`, remote)
        yield* link.send(JSON.stringify(packet))
      }
      while (host.peers.length > 1 || host.peers[0]!.received < 1) yield* Effect.yieldNow
      yield* Effect.repeat(host.advance(), { times: 9 })
      expect(host.peers.map(({ player }) => player)).toEqual(["0"])
      expect(host.session.read(court => court.counted)).toEqual({ fines: 0, waves: 1 })
      host.session.submit(new Fined({ by: 5 }))
      yield* Effect.repeat(host.advance({ "1": Input.neutral }), { times: 9 })
      expect(host.session.read(court => court.counted)).toEqual({ fines: 5, waves: 1 })
    }))))

  it("keeps what a member does beside what is said and pressed for it on the host", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const judged = many(CourtGame, { room: "court", seats: 2 })
      const host = yield* openHost(judged)
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("1", remote)
      const heard = (count: number) =>
        Effect.gen(function*() { while (host.peers[0]!.received < count) yield* Effect.yieldNow })
      const wave = (tick: number, by: number) =>
        link.send(host.wire.input("court", tick, { "1": Input.raise(Input.neutral, new Wave({ by })) }))
      const court = () => host.session.read(court => court.counted)

      // The member's frame of tick 1 is here before the host speaks, and its frame of tick 2 comes after the tick ran.
      yield* wave(1, 1)
      yield* heard(1)
      host.session.submit(new Fined({ by: 5 }))
      host.session.tell("1", new Wave({ by: 10 }))
      yield* host.advance()
      expect(court()).toEqual({ fines: 5, waves: 11 })
      host.session.submit(new Fined({ by: 5 }))
      host.session.tell("0", new Wave({ by: 100 }))
      yield* host.advance()
      expect(court()).toEqual({ fines: 10, waves: 111 })
      yield* wave(2, 1)
      yield* heard(2)
      yield* host.advance()
      expect(court()).toEqual({ fines: 10, waves: 112 })

      // A message that came too late for its own tick joins the same tick as the next answer and what the host presses.
      yield* Effect.repeat(host.advance(), { times: 19 })
      yield* wave(3, 1000)
      yield* heard(3)
      host.session.submit(new Fined({ by: 5 }))
      host.session.tell("1", new Wave({ by: 10_000 }))
      yield* Effect.repeat(host.advance(), { times: 19 })
      expect(court()).toEqual({ fines: 15, waves: 11_112 })
    }))))

  it("takes nothing for a tick before the link was served, and no more late frames than a window holds", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(plan, { maxPrediction: 4 })
      const heard = (count: number) => Effect.gen(function*() {
        while (host.peers.find(({ player }) => player === "0")!.received < count) yield* Effect.yieldNow
      })
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(10)
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const tap: Input.Frame = { actions: { "Link.Go": { held: false, pressed: true } }, groups: [] }
      const send = (tick: number) => link.send(host.wire.input("harbor", tick, { "0": tap }))
      yield* send(5)
      yield* heard(1)
      yield* run(20)
      expect(taps(host)).toBe(0)
      for (let tick = 11; tick < 21; tick++) yield* send(tick)
      yield* heard(11)
      yield* run(20)
      expect(taps(host)).toBe(4)
    }))))

  describe("keeps the match going for the others when one member", () => {
    /** A match of two that a server hosts, with a member that plays by the rules and one that sends what it likes. */
    const hosted = Effect.gen(function*() {
      const host = yield* openHost(plan, { maxPlayers: 2 })
      const attach = Effect.gen(function*() {
        const [link, remote] = yield* Transport.pair()
        yield* host.serve("0", remote)
        return link
      })
      const link = yield* attach
      const [near, far] = yield* Transport.pair()
      yield* host.serve("1", far)
      const other = yield* joinHost(RaceGame, near, { match: "harbor" })
      const run = (times: number) =>
        Effect.repeat(Effect.andThen(host.advance(), other.advance(Input.neutral)), { times: times - 1 })
      /** The host reads beside its clock, so wait until it has taken every packet, or has given the link up. */
      const heard = (count: number) =>
        Effect.gen(function*() {
          const peer = () => host.peers.find(({ player }) => player === "0")
          while ((peer()?.received ?? count) < count) yield* Effect.yieldNow
        })
      /** The other member still plays, and still sees the same match as the host. */
      const goesOn = Effect.gen(function*() {
        const from = other.session.confirmed.tick
        yield* run(20)
        while (other.session.confirmed.tick < host.session.confirmed.tick) {
          yield* Effect.yieldNow
          yield* other.settle
        }
        expect(other.session.confirmed.tick).toBeGreaterThan(from)
        expect(other.session.checkpoint()).toBe(host.session.checkpoint())
        expect(host.peers.find(({ player }) => player === "1")!.live).toBe(true)
      })
      return { attach, goesOn, heard, host, link, run }
    })
    /** Presses of buttons that the game does not list, under names that no other `mark` shares, in nearly a whole packet. */
    const presses = (mark: string): Input.Frame => ({
      actions: Object.fromEntries(Array.from({ length: 60 }, (_, at) =>
        [`${mark}/${at}/`.padEnd(1_000, "x"), { held: true, pressed: true }])),
      groups: []
    })

    /** How many actions the frame of member "0" names, in each confirmed tick. */
    const named = (host: Host) =>
      host.session.line.confirmedInputs.map(({ frames }) => Object.keys(frames["0"]?.actions ?? {}).length)

    // Four characters of a packet are twenty-one once the host has read the number and written it again.
    it.each([
      ["as the data of a message", (count: number) => `"Forged":[${Array(count).fill("1e20").join()}]`, 12_900],
      ["as the value of an axis", (count: number) => Array.from(Array(count).keys(), at => `"${at}":1e20`).join(), 5e3]
    ])("sends numbers that are longer in a commit, %s", (_name, forge, count) =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { attach, goesOn, heard, host, link, run } = yield* hosted
        yield* run(20)
        const packet = (tick: number) => {
          const text = host.wire.input("harbor", tick, { "0": { ...Input.neutral, actions: { Forged: [] } } })
            .replace(`"Forged":[]`, forge(count))
          expect(text.length).toBeGreaterThan(55_000)
          expect(text.length).toBeLessThan(65_536)
          return text
        }
        // One for a tick that is confirmed, which would join the next one, and one for the next one itself.
        yield* link.send(packet(3))
        yield* heard(1)
        expect(linked(host, "0")).toBe(false)
        const again = yield* attach
        yield* again.send(packet(host.session.state.tick + 1))
        yield* heard(1)
        expect(linked(host, "0")).toBe(false)
        yield* goesOn
      }))))

    it("presses other buttons in every late frame, which a prediction does not repeat", () =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { goesOn, heard, host, link, run } = yield* hosted
        yield* run(20)
        // The newest frame is in time and neutral, so nothing after it says what the member holds.
        yield* link.send(host.wire.input("harbor", host.session.state.tick + 1, { "0": Input.neutral }))
        for (let tick = 1; tick <= 10; tick++) {
          yield* link.send(host.wire.input("harbor", tick, { "0": presses(String(tick)) }))
        }
        yield* heard(11)
        yield* goesOn
        // Every press happened in one tick, and none of them is left in the ticks after it.
        const names = named(host)
        expect(names.filter(count => count > 0)).toEqual(Array(10).fill(60))
        expect(names.at(-1)).toBe(0)
      }))))

    it("sends a late frame over each of many links, one after the other", () =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { goesOn, host, run } = yield* hosted
        yield* run(20)
        const shut = yield* Deferred.make<void>()
        for (const ticks of [10, 7, 4, 2]) {
          // A newer link takes the place of the one before it, of which some late frames are still to happen.
          const [link, remote] = yield* Transport.pair()
          yield* host.serve("0", { ...remote, close: Effect.andThen(Deferred.await(shut), remote.close) })
          const from = host.session.confirmed.tick
          yield* run(ticks)
          const late = host.session.confirmed.tick - from
          expect(late).toBeGreaterThan(1)
          for (let tick = 1; tick <= late; tick++) {
            yield* link.send(host.wire.input("harbor", from + tick, { "0": presses(`${ticks}-${tick}`) }))
          }
          while (host.peers.at(-1)!.received < late) yield* Effect.yieldNow
        }
        expect(host.peers.filter(({ player }) => player === "0").length).toBeGreaterThan(3)
        yield* goesOn
        yield* Deferred.succeed(shut, undefined)
        const names = named(host)
        expect(Math.max(...names)).toBeLessThanOrEqual(120)
      }))))
  })

  it("refuses to hold a tick open for longer than a prediction may run", () => {
    const long = shared(plan, { role: "authority", maxPrediction: 4, confirmationDelay: 5 })
    expect(() => Effect.runSync(long)).toThrow(/grace/)
  })

  it("gives a member with no connection a neutral frame and not a repeat of its last one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(plan)
      // Nobody ever plays member "0". A prediction would repeat whatever it last held; neutral holds nothing.
      for (let at = 0; at < 6; at++) yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(6)
      const inputs = host.session.line.confirmedInputs
      expect(inputs.every(input => Object.keys(input.frames["0"]!.actions).length === 0)).toBe(true)
    }))))

  it("sends one press however many session ticks one tick of the page takes", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host } = yield* open
      // Three ticks of the peer against six of the room: the lead it measures is more than one tick.
      for (let at = 0; at < 3; at++) yield* client.advance(Input.neutral)
      for (let at = 0; at < 6; at++) yield* host.advance({ "1": Input.neutral })
      const before = client.session.progress().predicted
      yield* client.advance(tap)
      expect(client.session.progress().predicted - before).toBeGreaterThan(1)
      for (let at = 0; at < 8; at++) yield* host.advance({ "1": Input.neutral })
      // The device was sampled once, so the further ticks of this one repeat the hold and not the press.
      expect(pressed(host)).toBe(1)
    }))))

  it("keeps a press for the next tick it takes when it skips one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host } = yield* open
      // The peer is already further ahead than its measured lead, so this tick of the page takes no session tick.
      for (let at = 0; at < 3; at++) yield* client.advance(Input.neutral)
      const before = client.session.progress().predicted
      yield* client.advance(tap)
      expect(client.session.progress().predicted).toBe(before)
      for (let at = 0; at < 6; at++) yield* host.advance({ "1": Input.neutral })
      yield* client.advance(Input.neutral)
      for (let at = 0; at < 8; at++) yield* host.advance({ "1": Input.neutral })
      // The tick it skipped folded its frame into the next one it took, so the press is late but not lost.
      expect(pressed(host)).toBe(1)
    }))))

  /** The peer goes on by this many ticks of its own while the room stands still, and then both do. */
  const waiting = (ticks: number, does: (at: number) => Input.Frame) => Effect.gen(function*() {
    const { client, host } = yield* open
    const both = Effect.andThen(client.advance(), host.advance({ "1": Input.neutral }))
    yield* Effect.repeat(both, { times: 19 })
    // All that the room said is heard before the wait begins.
    yield* Effect.repeat(Effect.yieldNow, { times: 30 })
    for (let at = 0; at < ticks; at++) yield* client.advance(does(at))
    yield* Effect.repeat(both, { times: 59 })
    yield* client.settle
    expect(client.session.read(race => race.taps)).toBe(taps(host))
    return host
  })

  it("keeps two taps apart while the room stands still", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* waiting(60, at => at === 20 || at === 50 ? tap : Input.neutral)
      expect(taps(host)).toBe(2)
    }))))

  it("does eight taps at most after a long wait", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* waiting(600, at => at >= 20 && at % 5 === 0 ? tap : Input.neutral)
      expect(taps(host)).toBe(8)
    }))))

  it("loses no message and no turn of a wheel that came between two taps", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const waves = (by: number): Input.Frame => Input.raise(Input.neutral, new Wave({ by }))
      const does: Readonly<Record<number, Input.Frame>> = { 20: tap, 25: notch(), 30: waves(10), 40: tap, 45: notch(), 50: waves(100) }
      const host = yield* waiting(60, at => does[at] ?? Input.neutral)
      expect(taps(host)).toBe(112)
      expect(zoomed(host)).toBe(2)
    }))))

  it("holds what the player holds now while older taps are still to come", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const zoom = (by: number, frame = Input.neutral): Input.Frame => ({ ...frame, actions: { ...frame.actions, [Pad.Zoom.id]: by } })
      // The stick is let go after the second tap, and the button with it.
      const host = yield* waiting(60, at => at < 20 ? Input.neutral : at <= 50 ? zoom(1, at % 10 === 0 ? tap : Input.neutral) : Input.neutral)
      const frames = host.session.line.confirmedInputs.map(input => input.frames["0"]!).filter(({ actions }) => {
        const go = actions[Pad.Go.id]
        return typeof go === "object" && "pressed" in go && go.pressed
      })
      expect(frames).toHaveLength(4)
      for (const { actions } of frames) expect(actions).toMatchObject({ [Pad.Go.id]: { held: false }, [Pad.Zoom.id]: 0 })
    }))))

  it.each([
    ["skips", 2, 1],
    ["doubles", 1, 2]
  ])("counts what a sampled wheel turned once on the ticks it %s", (_name, mine, theirs) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host } = yield* open
      const seat = Input.sampler({ controls: [PadKeys] })
      let turned = 0
      for (let at = 0; at < 60 * mine; at++) {
        if (at % 3 === 0) {
          seat.wheel(0, 100)
          turned++
        }
        yield* client.advance(seat.sample())
        if (at % mine === mine - 1) {
          for (let i = 0; i < theirs; i++) yield* host.advance({ "1": Input.neutral })
        }
      }
      for (let at = 0; at < 40; at++) {
        yield* client.advance(seat.sample())
        yield* host.advance({ "1": Input.neutral })
      }
      expect(zoomed(host)).toBe(turned)
    }))))

  it.each([1, 2, 3, 4])("counts every notch once whatever the clocks and a bad link do, seed %i", seed =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const network = yield* TestNetwork.pair({
        seed, capacity: 1_024, latency: 3, jitter: 2, upstream: { latency: 3, jitter: 3, duplicate: 0.2, reorder: true }
      })
      const host = yield* openHost(plan)
      yield* host.serve("0", network.server)
      network.advance(10)
      const client = yield* joinHost(RaceGame, network.client, { match: "harbor" })
      const seat = Input.sampler({ controls: [PadKeys] })
      let turned = 0
      /** Ticks of the client against ticks of the host. The wheel turns several notches on end, and some of them back. */
      const play = (times: number, mine: number, theirs: number, wheel = [1, 1, 1, 0, -1]) =>
        Effect.gen(function*() {
          for (let at = 0; at < times; at++) {
            for (let i = 0; i < mine; i++) {
              const notches = wheel[(at * mine + i) % wheel.length]!
              seat.wheel(0, 100 * notches)
              turned += notches
              yield* client.advance(seat.sample())
            }
            for (let i = 0; i < theirs; i++) {
              network.advance()
              yield* host.advance({ "1": Input.neutral })
            }
          }
        })
      yield* play(30, 1, 1)
      yield* play(30, 2, 1)
      yield* play(30, 1, 2)
      // The room stalls, then the page does, for longer than either may run ahead.
      yield* play(1, 40, 0)
      yield* play(20, 1, 1)
      yield* play(1, 0, 40)
      yield* play(20, 3, 2)
      yield* play(80, 1, 1, [0])
      expect(turned).toBeGreaterThan(50)
      expect(zoomed(host)).toBe(turned)
      expect(client.session.read(race => race.zoom)).toBe(turned)
      const took = host.session.line.confirmedInputs.map(input => read(input.frames["0"] ?? Input.neutral, Pad.Zoom))
      expect(Math.max(...took.map(Math.abs))).toBe(1)
    }))))

  it("refuses a peer whose clock runs at another rate", () =>
    Effect.runPromise(Effect.gen(function*() {
      const outcome = yield* Effect.exit(Effect.scoped(Effect.gen(function*() {
        const host = yield* openHost(plan, { dt: 1 / 60 })
        const [link, remote] = yield* Transport.pair()
        yield* host.serve("0", remote)
        yield* joinHost(RaceGame, link, { match: "harbor", dt: 1 / 30 })
      })))
      expect(outcome._tag).toBe("Failure")
      expect(String(Cause.squash(Exit.isFailure(outcome) ? outcome.cause : Cause.empty))).toMatch(/seconds a tick/)
    })))
})

describe("a frame folded from two samples", () => {
  const press = { held: true, pressed: true }
  const hold = { held: true, pressed: false }

  it("keeps the later hold and a press of either sample", () => {
    expect(Input.merge({ actions: { go: press }, groups: [] }, {
      actions: {}, groups: []
    }).actions["go"]).toEqual({ held: false, pressed: true })
    expect(Input.merge({ actions: { go: hold }, groups: [] }, {
      actions: { go: press }, groups: []
    }).actions["go"]).toEqual({ held: true, pressed: true })
    expect(Input.merge({ actions: { steer: 0.5 }, groups: [] }, {
      actions: { steer: -1 }, groups: []
    }).actions["steer"]).toBe(-1)
  })

  it("carries every message in the order they were told, and what it holds beside one", () => {
    const wave = (by: number) => Input.raise(Input.neutral, new Wave({ by }))
    const id = Wave.tag
    expect(Input.merge(wave(1), wave(2)).actions[id]).toEqual([{ by: 1 }, { by: 2 }])
    expect(Input.merge(wave(1), Input.neutral).actions[id]).toEqual([{ by: 1 }])
    expect(Input.merge(Input.neutral, wave(2)).actions[id]).toEqual([{ by: 2 }])
    expect(Input.predict(wave(1))).toEqual(Input.neutral)
  })

  it("carries every press group once", () => {
    const folded = Input.merge(
      { actions: {}, groups: [["Ui.Confirm", "Sail.Boost"]] },
      { actions: {}, groups: [] }
    )
    expect(folded.groups).toEqual([["Ui.Confirm", "Sail.Boost"]])
    // A doubled tick repeats the hold and nothing else, which is what keeps one tap one press.
    expect(Input.predict(folded)).toEqual(Input.neutral)
  })
})
