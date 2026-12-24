/**
 * The link between a tree and its room: leaving it, joining it again, pacing against the host's clock, and what the
 * authority does about a member it stops hearing from.
 *
 * `scene-online.test.ts` covers a link that works. This file covers the lifetimes and the clocks around it.
 */
import { Cause, Deferred, Effect, Exit, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Story, TestNetwork } from "arcadekit/testing"

class Toggle extends Message.make("Toggle") {}
class Bumped extends Message.make("Bumped", { at: Schema.Int }) {}

const Pad = Input.actions("Link", {
  Go: Input.button([Input.key("KeyG")]), Wave: Input.choice({ by: Schema.Int }), Zoom: Input.axis([Input.wheel("y")])
})
const Note = Input.actions("Note", { Write: Input.choice({ text: Schema.String }) })

const Race = Scene.simulation({
  name: "Race",
  emits: [Bumped],
  input: Pad,
  model: Schema.Struct({ ticks: Schema.Int, taps: Schema.Int, zoom: Schema.Finite })
})
const RaceLogic = Race.logic({
  init: () => ({ ticks: 0, taps: 0, zoom: 0 }),
  on: {
    Wave: ($, { by }) => $.evolve({ taps: n => n + by }),
    Go: $ => $.evolve({ taps: n => n + 1 }).emit(new Bumped({ at: $.tick }))
  },
  step: $ => $.evolve({ ticks: n => n + 1, zoom: n => n + $.input.Zoom })
})

/** What only the authority of a match says, as a policy would. */
class Fined extends Message.authority("Fined", { by: Schema.Int }) {}
const Court = Scene.simulation({
  name: "Court", model: Schema.Struct({ fines: Schema.Int, waves: Schema.Int }),
  input: { Wave: Pad.Wave }, accepts: [Fined]
})
const CourtLogic = Court.logic({
  init: () => ({ fines: 0, waves: 0 }),
  on: {
    Wave: ($, { by }) => $.evolve({ waves: n => n + by }),
    Fined: ($, { by }) => $.evolve({ fines: n => n + by })
  }
})

const Lobby = Scene.local({
  name: "Lobby",
  accepts: [Toggle],
  input: Note,
  model: Schema.Struct({ on: Schema.Boolean, heard: Schema.Array(Schema.Int), note: Schema.String })
})
const LobbyLogic = Lobby.logic({
  // The session child comes and goes, so the scene above it depends on the simulation as an optional one.
  uses: [Scene.optional(Race)],
  init: () => ({ on: true, heard: [], note: "" }),
  on: {
    Toggle: $ => $.evolve({ on: open => !open }),
    Write: ($, { text }) => $.evolve({ note: text }),
    Race: { Bumped: ($, { at }) => $.evolve({ heard: heard => [...heard, at] }) }
  },
  children: ({ model }) => ({ race: model.on && Session.online(RaceLogic, { room: "harbor", seats: 2 }) })
})
const RaceView = Browser.scene(RaceLogic).make({ view: (h, model) => h.p.children(`${model.ticks}/${model.taps}`) })
const LobbyView = Browser.scene(LobbyLogic).make({ view: h => h.div(h.children.race(RaceView)) })

interface Room {
  readonly layer: Layer.Layer<Session.Transport>
  /** How many times the tree asked the room for a link, and how many of those links have been released. */
  readonly asked: () => number
  readonly left: () => number
  readonly host: () => SessionHost.Host | undefined
  /** Every packet the tree sent. */
  readonly packets: readonly string[]
  /** Break the link from the room's side, the way a socket drops. */
  readonly cut: Effect.Effect<void>
}

/**
 * A room that hands one end of an in-process pair to the tree and hosts the other, counting the links it hands out
 * and releases. `answer` delays the answer, which is how a node can be deselected while its join is still pending.
 */
function room(options: { readonly answer?: Effect.Effect<void>; readonly member?: string | null } = {}): Room {
  const counts = { asked: 0, left: 0 }
  const packets: string[] = []
  let served: SessionHost.Host | undefined
  let mine: Transport.Connection | undefined
  const member = options.member === undefined ? "0" : options.member
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () =>
      Effect.gen(function*() {
        counts.asked++
        yield* Effect.addFinalizer(() => Effect.sync(() => { counts.left++ }))
        if (options.answer) yield* options.answer
        const [here, there] = yield* Transport.pair()
        const host = yield* SessionHost.host(Session.online(RaceLogic, { room: "harbor", seats: 2 }), {
          match: "harbor", signature: "link/1", authority: "1"
        })
        yield* host.serve(member, there)
        served = host
        mine = there
        const send: typeof here.send = packet => {
          packets.push(packet)
          return here.send(packet)
        }
        return { connection: { ...here, send }, member, signature: "link/1" }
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

/** Tick the tree until the condition holds. A room answers out of tick, so nothing here sleeps a fixed time. */
const until = (story: Story.Local, holds: () => boolean) =>
  Effect.gen(function*() {
    for (let at = 0; at < 400 && !holds(); at++) {
      yield* story.tick()
      yield* Effect.sleep("2 millis")
    }
    expect(holds()).toBe(true)
  })

/** Tick until the room has answered and the tree holds a live link. */
const connected = (story: Story.Local, at: Room) =>
  Effect.gen(function*() {
    yield* until(story, () => at.host() !== undefined)
    yield* story.tick()
  })

/** One confirmed tick of the match as the room sees it: the other member idles. */
const beat = (at: Room, times = 1) =>
  Effect.forEach(Array.from({ length: times }), () =>
    Effect.suspend(() =>
      at.host() === undefined ? Effect.void : Effect.orDie(at.host()!.advance({ "1": Input.neutral }))
    ), { discard: true })

describe("a tree that holds a link", () => {
  it("leaves the room when its session child is deselected", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      expect(harbor.left()).toBe(0)

      yield* story.send(Lobby, new Toggle())
      yield* until(story, () => harbor.left() === 1)
      // The join owns a scope of its own, so deselecting the child releases that link and nothing else.
      expect(harbor.asked()).toBe(1)
      expect(harbor.left()).toBe(1)
      expect(yield* story.model(Race)).toBeUndefined()
      expect((yield* story.view(Lobby))?.links.get("race")).toBeUndefined()
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("sends the room the choices its scenes list, and none that only a local scene hears", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      yield* story.click(Lobby, Note.Write({ text: "a secret" }))
      yield* story.click(Race, Pad.Wave({ by: 3 }))
      yield* story.tick(2)
      expect((yield* story.model(Lobby))?.note).toBe("a secret")
      expect((yield* story.model(Race))?.taps).toBe(3)
      expect(harbor.packets.join()).toContain(Pad.Wave.id)
      expect(harbor.packets.join()).not.toMatch(/Note\.Write|a secret/)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("closes the tree's links when the tree itself goes", () => {
    const harbor = room()
    return Effect.runPromise(Effect.gen(function*() {
      yield* Effect.scoped(Effect.gen(function*() {
        const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
        yield* connected(story, harbor)
        expect(harbor.left()).toBe(0)
      }))
      expect(harbor.left()).toBe(1)
    }).pipe(Effect.provide(harbor.layer)))
  })

  it("hands the tree what the room confirmed before the link broke", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      yield* story.press(0, Pad.Go)
      yield* story.tick()
      // The room confirms the press and says so, and the link breaks before the tree ticks again.
      yield* beat(harbor, 4)
      yield* story.tick()
      yield* harbor.cut
      for (let at = 0; at < 6; at++) yield* story.tick()
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("lost")
      // What the room confirmed is a fact of the match, so a broken link does not take the message with it.
      expect((yield* story.model(Lobby))?.heard).toHaveLength(1)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("joins once for a child deselected and selected again while the first join is pending", () => {
    const gate = Deferred.makeUnsafe<void>()
    const harbor = room({ answer: Deferred.await(gate) })
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      // The room has been asked and holds its answer.
      yield* until(story, () => harbor.asked() === 1)
      // Off and on again before it answers: the first join belongs to a life that is over.
      yield* story.send(Lobby, new Toggle())
      yield* until(story, () => harbor.left() === 1)
      yield* story.send(Lobby, new Toggle())
      yield* until(story, () => harbor.asked() === 2)
      yield* Deferred.succeed(gate, undefined)
      yield* connected(story, harbor)
      // The stale join never installed itself over the new one: one life, one link.
      expect(harbor.asked()).toBe(2)
      expect(harbor.left()).toBe(1)
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      expect(yield* story.model(Race)).toBeDefined()
    })).pipe(Effect.provide(harbor.layer)))
  })
})

describe("a tree paced against its room", () => {
  it("keeps its match while its page is hidden and lets go of what it held", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      yield* story.hold(0, Pad.Go, true)
      for (let at = 0; at < 20; at++) {
        yield* story.tick()
        yield* beat(harbor)
      }
      // A hidden page gives the tree no ticks at all, while the room goes on for five seconds.
      for (let at = 0; at < 300; at++) {
        yield* beat(harbor)
        yield* Effect.yieldNow
      }
      const held = harbor.host()!.session.line.confirmedInputs.at(-1)!.frames["0"]!
      // Nobody is at this station, so the room must not go on hearing the button it last held.
      expect(held.actions).toEqual({})
      yield* story.tick(2)
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      const ran = (yield* story.model(Race))?.ticks ?? 0
      expect(Math.abs(harbor.host()!.session.confirmed.tick - ran)).toBeLessThan(30)
    })).pipe(Effect.provide(harbor.layer)))
  })

  for (
    const [name, tree, host] of [
      ["faster than its host", 2, 1],
      ["slower than its host", 1, 2]
    ] as const
  ) {
    it(`stays within a bounded lead when its clock runs ${name}`, () => {
      const harbor = room()
      return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
        yield* connected(story, harbor)
        for (let at = 0; at < 200; at++) {
          yield* story.tick(tree)
          yield* beat(harbor, host)
        }
        const link = (yield* story.view(Lobby))?.links.get("race")
        expect(link?.status).toBe("live")
        const ran = (yield* story.model(Race))?.ticks ?? 0
        // Without pacing one clock would simply run away from the other, by one tick per tick of the difference.
        expect(Math.abs(harbor.host()!.session.confirmed.tick - ran)).toBeLessThan(30)
      })).pipe(Effect.provide(harbor.layer)))
    })
  }

  it("loses no press on a tick it skips and repeats none on a tick it doubles", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      // Run the tree far ahead of its host, so the pacer is skipping ticks, and tap once in the middle of it.
      yield* story.tick(8)
      yield* story.press(0, Pad.Go)
      yield* story.tick(8)
      for (let at = 0; at < 40; at++) {
        yield* beat(harbor)
        yield* story.tick()
      }
      // Exactly one press reached the simulation, and the room confirmed exactly one message for it.
      expect((yield* story.model(Race))?.taps).toBe(1)
      expect((yield* story.model(Lobby))?.heard).toHaveLength(1)

      // Now let the room run ahead, so the pacer is taking two session ticks per tick of the tree, and tap again.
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
      expect((yield* story.model(Race))?.taps).toBe(2)
      expect((yield* story.model(Lobby))?.heard).toHaveLength(2)
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("counts each notch of a wheel once, on the ticks it skips and on the ticks it doubles", () => {
    const harbor = room()
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* connected(story, harbor)
      const ran = Effect.map(story.model(Race), race => race!.ticks)
      let turned = 0
      /** Ticks of the tree against ticks of its host. The wheel turns a notch in every third tick of the tree. */
      const play = (times: number, tree: number, host: number) =>
        Effect.gen(function*() {
          for (let at = 0; at < times * tree; at++) {
            const notch = at % 3 === 0 ? 1 : 0
            turned += notch
            yield* story.hold(0, Pad.Zoom, notch)
            yield* story.tick()
            if (at % tree === tree - 1) yield* beat(harbor, host)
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
      expect(harbor.host()!.session.model(Race)?.zoom).toBe(turned)

      const after = yield* ran
      yield* play(60, 1, 2)
      expect((yield* ran) - after).toBeGreaterThan(60)
      yield* rest
      expect(harbor.host()!.session.model(Race)?.zoom).toBe(turned)
      expect((yield* story.model(Race))?.zoom).toBe(turned)
    })).pipe(Effect.provide(harbor.layer)))
  })
})

/** One sampled tick of the pad with `go` going down. */
const tap: Input.Frame = Object.freeze({
  actions: { [Pad.Go.id]: { held: true, pressed: true } }, groups: [], messages: []
})

/** One sampled tick of the pad with its wheel turned this many notches. */
function notch(notches = 1): Input.Frame {
  const seat = Input.sampler({ actions: [Pad] })
  seat.wheel(0, 100 * notches)
  return seat.sample()
}

/** How many of the frames the room confirmed for member "0" carry a press. */
const pressed = (host: SessionHost.Host) =>
  host.session.line.confirmedInputs.filter(input =>
    Object.values(input.frames["0"]?.actions ?? {}).some(action =>
      typeof action === "object" && "pressed" in action && action.pressed)
  ).length

describe("the authority and a member it stops hearing", () => {
  const plan = Session.online(RaceLogic, { room: "harbor", seats: 2 })
  const open = Effect.gen(function*() {
    const host = yield* SessionHost.host(plan, { match: "harbor", signature: "link/1", authority: "1" })
    const [link, remote] = yield* Transport.pair()
    yield* host.serve("0", remote)
    const client = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "link/1", player: "0"
    })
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
      // The host runs three ticks before the peer says anything, and still takes its frame for the oldest of them.
      yield* host.advance({ "1": Input.neutral })
      yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(0)
      yield* client.advance(Input.neutral)
      yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBeGreaterThan(0)
      expect(host.peers[0]!.heard).toBeGreaterThan(0)
    }))))

  it("drops a peer that sends nonsense and goes on with the match", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      yield* link.send("{ not a packet")
      for (let at = 0; at < 20; at++) yield* host.advance({ "1": Input.neutral })
      expect(host.peers[0]!.live).toBe(false)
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
      const host = yield* SessionHost.host(plan, {
        match: "harbor", signature: "link/1", authority: "1", sendCapacity: 4
      })
      let taken = 0, writing = false, closed = 0
      // It takes the start packet and then blocks inside its first commit.
      yield* host.serve(null, {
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
      const client = yield* SessionHost.join(RaceLogic, link, { match: "harbor", signature: "link/1", player: "0" })
      const tick = Effect.gen(function*() {
        yield* client.tick(Input.neutral)
        yield* host.advance({ "1": Input.neutral })
        yield* Effect.sleep(1)
        yield* client.settle
      })
      yield* Effect.timeout(Effect.andThen(tick, Effect.andThen(tick, tick)), 2_000)
      expect(writing).toBe(true)
      expect(host.peers[0]).toMatchObject({ live: true, queued: 2 })
      yield* Effect.timeout(Effect.repeat(tick, { times: 4 }), 2_000)
      expect(host.peers.map(peer => peer.live)).toEqual([false, true])
      // The last commit is still crossing the link when the host has moved on, and a loaded machine takes its time.
      while (client.session.confirmed.tick < host.session.confirmed.tick) {
        yield* Effect.sleep(1)
        yield* client.settle
      }
      expect({ writing, closed }).toEqual({ writing: false, closed: 1 })
    }))))

  it("gives up a peer that floods it, and counts afresh every tick", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(plan, {
        match: "harbor", signature: "link/1", authority: "1", inputBudget: 3
      })
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const packet = host.wire.input("harbor", "0", 1, Input.neutral)
      const send = (count: number) =>
        Effect.andThen(Effect.repeat(link.send(packet), { times: count - 1 }), Effect.sleep(5))
      yield* send(3)
      yield* host.advance({ "1": Input.neutral })
      yield* send(3)
      expect(host.peers[0]).toMatchObject({ live: true, received: 6 })
      yield* send(1)
      expect(host.peers[0]!.live).toBe(false)
      yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(2)
    }))))

  it("stores no frame for a tick no honest peer could have reached", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      for (const at of [5, 1_000, 1_000_000]) yield* link.send(host.wire.input("harbor", "0", at, Input.neutral))
      // The host reads beside its clock, so look only once it has taken all three.
      while (host.peers[0]!.received < 3) yield* Effect.yieldNow
      expect(host.session.line.arrived(5)).toEqual(["0"])
      expect(host.session.line.arrived(1_000)).toEqual([])
      expect(host.session.line.arrived(1_000_000)).toEqual([])
      // The lead a peer is told to hold comes from this number, so a false claim must not reach it either.
      expect(host.peers[0]!.heard).toBe(5)
    }))))

  it("lets a tap and a choice that came after their tick was confirmed happen in the next open tick, once", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      const taps = () => host.session.model(Race)?.taps
      const tap: Input.Frame = { actions: { "Link.Go": { held: true, pressed: true } }, groups: [], messages: [] }
      const held = () => {
        const go = host.session.line.confirmedInputs.at(-1)?.frames["0"]?.actions["Link.Go"]
        return typeof go === "object" && "held" in go && go.held
      }
      const send = (tick: number, frame: Input.Frame) => link.send(host.wire.input("harbor", "0", tick, frame))
      const heard = (count: number) =>
        Effect.gen(function*() { while (host.peers[0]!.received < count) yield* Effect.yieldNow })
      yield* run(20)
      expect(host.session.confirmed.tick).toBeGreaterThan(10)
      // Two taps and a choice, each late, and each delivered twice by the network.
      for (const _ of [1, 2]) {
        yield* send(3, tap)
        yield* send(4, Input.raise(tap, Pad.Wave({ by: 10 })))
      }
      yield* heard(4)
      yield* run(1)
      expect(taps()).toBe(1)
      yield* run(1)
      expect(taps()).toBe(12)
      // The newest late frame says the button is down, so the host takes it as down.
      expect(held()).toBe(true)
      yield* send(3, tap)
      yield* heard(5)
      yield* run(20)
      expect(taps()).toBe(12)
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
      yield* link.send(host.wire.input("harbor", "0", 1, notch()))
      while (host.peers[0]!.received < 1) yield* Effect.yieldNow
      yield* Effect.repeat(host.advance({ "1": Input.neutral }), { times: 19 })
      expect(host.session.confirmed.tick).toBeGreaterThan(10)
      expect(host.session.model(Race)?.zoom).toBe(1)
    }))))

  it("counts a notch that came after its tick was confirmed once, in the next open tick", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(20)
      const late = host.wire.input("harbor", "0", 3, notch())
      // The network delivers it twice.
      yield* link.send(late)
      yield* link.send(late)
      while (host.peers[0]!.received < 2) yield* Effect.yieldNow
      yield* run(1)
      expect(host.session.model(Race)?.zoom).toBe(1)
      yield* run(5)
      expect(host.session.model(Race)?.zoom).toBe(1)
    }))))

  it("takes one step a tick of notches that come in together, until it has taken them all", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host, link } = yield* open
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      const turn = (...ticks: readonly number[]) =>
        Effect.gen(function*() {
          const before = host.peers[0]!.received
          for (const tick of ticks) yield* link.send(host.wire.input("harbor", "0", tick, notch()))
          while (host.peers[0]!.received < before + ticks.length) yield* Effect.yieldNow
        })
      yield* run(20)
      // Three notches for ticks that are settled go into the next one, which has a notch of its own.
      const next = host.session.state.tick + 1
      yield* turn(3, 4, 5, next)
      const zooms: (number | undefined)[] = []
      for (let at = 0; at < 8; at++) {
        yield* run(1)
        zooms.push(host.session.model(Race)?.zoom)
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
      for (const at of [3, host.session.state.tick + 1]) yield* link.send(host.wire.input("harbor", "0", at, forged))
      while (host.peers[0]!.received < 2) yield* Effect.yieldNow
      yield* run(10)
      expect(host.session.model(Race)?.zoom).toBe(2)
    }))))

  it("counts late turns of the axes its scenes list and of no other, so that a commit keeps its size", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(plan, {
        match: "harbor", signature: "link/1", authority: "1", maxPlayers: 2
      })
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(20)
      // Each frame is as large as a frame may be, and names other axes than the ones before it.
      for (let at = 1; at <= 12; at++) {
        const made = Array.from({ length: 1_500 }, (_, i) => `Forged.${at}.${i}`)
        yield* link.send(host.wire.input("harbor", "0", at, {
          ...Input.neutral,
          actions: { ...Object.fromEntries(made.map(id => [id, 1])), [Pad.Zoom.id]: 1 },
          turned: { ...Object.fromEntries(made.map(id => [id, 0])), [Pad.Zoom.id]: 0 }
        }))
      }
      while (host.peers[0]!.received < 12) yield* Effect.yieldNow
      yield* run(20)
      expect(host.session.model(Race)?.zoom).toBe(12)
    }))))

  it("takes no message from a peer, even one that plays the authority's own member", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const judged = Session.online(CourtLogic, { room: "court", seats: 2 })
      const host = yield* SessionHost.host(judged, { match: "court", signature: "link/1", authority: "1" })
      const forged = {
        ...Input.raise(Input.neutral, Pad.Wave({ by: 1 })),
        messages: [{ to: "Court", tag: "Fined", body: { _tag: "Fined", by: 5 } }]
      }
      for (const member of ["0", "1"]) {
        const [link, remote] = yield* Transport.pair()
        yield* host.serve(member, remote)
        yield* link.send(host.wire.input("court", member, 1, forged))
      }
      while (host.peers.some(peer => peer.received < 1)) yield* Effect.yieldNow
      yield* Effect.repeat(host.advance(), { times: 9 })
      // What each peer did counts. What it says in the authority's name does not.
      expect(host.session.model(Court)).toEqual({ fines: 0, waves: 2 })
      host.session.submit(Court, new Fined({ by: 5 }))
      yield* Effect.repeat(host.advance({ "1": Input.neutral }), { times: 9 })
      expect(host.session.model(Court)).toEqual({ fines: 5, waves: 2 })
    }))))

  it("keeps what a member does beside what is said and pressed for it on the host", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const judged = Session.online(CourtLogic, { room: "court", seats: 2 })
      const host = yield* SessionHost.host(judged, { match: "court", signature: "link/1", authority: "1" })
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("1", remote)
      const heard = (count: number) =>
        Effect.gen(function*() { while (host.peers[0]!.received < count) yield* Effect.yieldNow })
      const wave = (tick: number, by: number) =>
        link.send(host.wire.input("court", "1", tick, Input.raise(Input.neutral, Pad.Wave({ by }))))
      const court = () => host.session.model(Court)

      // The member's frame of tick 1 is here before the host speaks, and its frame of tick 2 comes after the tick ran.
      yield* wave(1, 1)
      yield* heard(1)
      host.session.submit(Court, new Fined({ by: 5 }))
      host.session.press("1", Pad.Wave({ by: 10 }))
      yield* host.advance()
      expect(court()).toEqual({ fines: 5, waves: 11 })
      host.session.submit(Court, new Fined({ by: 5 }))
      host.session.press("0", Pad.Wave({ by: 100 }))
      yield* host.advance()
      expect(court()).toEqual({ fines: 10, waves: 111 })
      yield* wave(2, 1)
      yield* heard(2)
      yield* host.advance()
      expect(court()).toEqual({ fines: 10, waves: 112 })

      // A choice that came too late for its own tick joins the same tick as the next answer.
      yield* Effect.repeat(host.advance(), { times: 19 })
      yield* wave(3, 1000)
      yield* heard(3)
      host.session.submit(Court, new Fined({ by: 5 }))
      yield* Effect.repeat(host.advance(), { times: 19 })
      expect(court()).toEqual({ fines: 15, waves: 1112 })
    }))))

  it("takes nothing for a tick before the link was served, and no more late frames than a window holds", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(plan, {
        match: "harbor", signature: "link/1", authority: "1", maxPrediction: 4, inputBudget: 100
      })
      const run = (times: number) => Effect.repeat(host.advance({ "1": Input.neutral }), { times: times - 1 })
      yield* run(10)
      const [link, remote] = yield* Transport.pair()
      yield* host.serve("0", remote)
      const tap: Input.Frame = { actions: { "Link.Go": { held: false, pressed: true } }, groups: [], messages: [] }
      const send = (tick: number) => link.send(host.wire.input("harbor", "0", tick, tap))
      yield* send(5)
      while (host.peers[0]!.received < 1) yield* Effect.yieldNow
      yield* run(20)
      expect(host.session.model(Race)?.taps).toBe(0)
      for (let tick = 11; tick < 21; tick++) yield* send(tick)
      while (host.peers[0]!.received < 11) yield* Effect.yieldNow
      yield* run(20)
      expect(host.session.model(Race)?.taps).toBe(4)
    }))))

  describe("keeps the match going for the others when one member", () => {
    /** A match of two that a server hosts, with a member that plays by the rules and one that sends what it likes. */
    const hosted = Effect.gen(function*() {
      const host = yield* SessionHost.host(plan, { match: "harbor", signature: "link/1", maxPlayers: 2 })
      const attach = Effect.gen(function*() {
        const [link, remote] = yield* Transport.pair()
        yield* host.serve("0", remote)
        return link
      })
      const link = yield* attach
      const [near, far] = yield* Transport.pair()
      yield* host.serve("1", far)
      const other = yield* SessionHost.join(RaceLogic, near, { match: "harbor", signature: "link/1", player: "1" })
      const run = (times: number) =>
        Effect.repeat(Effect.andThen(host.advance(), other.advance(Input.neutral)), { times: times - 1 })
      /** The host reads beside its clock, so wait until it has taken every packet, or has given the link up. */
      const heard = (at: number, count: number) =>
        Effect.gen(function*() {
          const peers = () => host.peers.filter(({ player }) => player === "0")
          while (peers()[at]!.live && peers()[at]!.received < count) yield* Effect.yieldNow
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
    /** Presses of buttons that no scene lists, under names that no other `mark` shares, in nearly a whole packet. */
    const presses = (mark: string): Input.Frame => ({
      actions: Object.fromEntries(Array.from({ length: 60 }, (_, at) =>
        [`${mark}/${at}/`.padEnd(1_000, "x"), { held: true, pressed: true }])),
      groups: [], messages: []
    })

    /** How many actions the frame of member "0" names, in each confirmed tick. */
    const named = (host: SessionHost.Host) =>
      host.session.line.confirmedInputs.map(({ frames }) => Object.keys(frames["0"]?.actions ?? {}).length)

    // Four characters of a packet are twenty-one once the host has read the number and written it again.
    it.each([
      ["as the data of a choice", (count: number) => `"Forged":[${Array(count).fill("1e20").join()}]`, 12_900],
      ["as the value of an axis", (count: number) => Array.from(Array(count).keys(), at => `"${at}":1e20`).join(), 5e3]
    ])("sends numbers that are longer in a commit, %s", (_name, forge, count) =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { attach, goesOn, heard, host, link, run } = yield* hosted
        yield* run(20)
        const packet = (tick: number) => {
          const text = host.wire.input("harbor", "0", tick, { ...Input.neutral, actions: { Forged: [] } })
            .replace(`"Forged":[]`, forge(count))
          expect(text.length).toBeGreaterThan(55_000)
          expect(text.length).toBeLessThan(65_536)
          return text
        }
        // One for a tick that is confirmed, which would join the next one, and one for the next one itself.
        yield* link.send(packet(3))
        yield* heard(0, 1)
        expect(host.peers[0]!.live).toBe(false)
        const again = yield* attach
        yield* again.send(packet(host.session.state.tick + 1))
        yield* heard(1, 1)
        expect(host.peers[2]!.live).toBe(false)
        yield* goesOn
      }))))

    it("presses other buttons in every late frame, which a prediction does not repeat", () =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { goesOn, heard, host, link, run } = yield* hosted
        yield* run(20)
        // The newest frame is in time and neutral, so nothing after it says what the member holds.
        yield* link.send(host.wire.input("harbor", "0", host.session.state.tick + 1, Input.neutral))
        for (let tick = 1; tick <= 10; tick++) {
          yield* link.send(host.wire.input("harbor", "0", tick, presses(String(tick))))
        }
        yield* heard(0, 11)
        yield* goesOn
        // Every press happened in one tick, and none of them is left in the ticks after it.
        const names = named(host)
        expect(names.filter(count => count > 0)).toEqual(Array(10).fill(60))
        expect(names.at(-1)).toBe(0)
      }))))

    it("sends a late frame over each of many links", () =>
      Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const { attach, goesOn, heard, host, link, run } = yield* hosted
        const links = [link]
        while (links.length < 8) links.push(yield* attach)
        yield* run(20)
        for (const [at, one] of links.entries()) {
          yield* one.send(host.wire.input("harbor", "0", 3, presses(String(at))))
          yield* heard(at, 1)
        }
        yield* goesOn
        const names = named(host)
        expect(Math.max(...names)).toBeLessThanOrEqual(120)
      }))))
  })

  it("refuses to hold a tick open for longer than a prediction may run", () => {
    const long = Session.run(plan, { role: "authority", authority: "1", maxPrediction: 4, confirmationDelay: 5 })
    expect(() => Effect.runSync(long)).toThrow(/grace/)
  })

  it("gives a member with no connection a neutral frame and not a repeat of its last one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(plan, { match: "harbor", signature: "link/1", authority: "1" })
      // Nobody ever plays member "0". A prediction would repeat whatever it last held; neutral holds nothing.
      for (let at = 0; at < 6; at++) yield* host.advance({ "1": Input.neutral })
      expect(host.session.confirmed.tick).toBe(6)
      const inputs = host.session.line.confirmedInputs
      expect(inputs.every(input => Object.keys(input.frames["0"]!.actions).length === 0)).toBe(true)
    }))))

  it("sends one press however many session ticks one tick of the tree takes", () =>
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
      // The peer is already further ahead than its measured lead, so this tick of the tree takes no session tick.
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

  it.each([
    ["skips", 2, 1],
    ["doubles", 1, 2]
  ])("counts what a sampled wheel turned once on the ticks it %s", (_name, mine, theirs) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { client, host } = yield* open
      const seat = Input.sampler({ actions: [Pad] })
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
      expect(host.session.model(Race)?.zoom).toBe(turned)
    }))))

  it.each([1, 2, 3, 4])("counts every notch once whatever the clocks and a bad link do, seed %i", seed =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const network = yield* TestNetwork.pair({
        seed, capacity: 1_024, latency: 3, jitter: 2, upstream: { latency: 3, jitter: 3, duplicate: 0.2, reorder: true }
      })
      const host = yield* SessionHost.host(plan, { match: "harbor", signature: "link/1", authority: "1" })
      yield* host.serve("0", network.server)
      network.advance(10)
      const client = yield* SessionHost.join(RaceLogic, network.client, {
        match: "harbor", signature: "link/1", player: "0"
      })
      const seat = Input.sampler({ actions: [Pad] })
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
      expect(host.session.model(Race)?.zoom).toBe(turned)
      expect(client.session.model(Race)?.zoom).toBe(turned)
      const took = host.session.line.confirmedInputs.map(input => Input.read(input.frames["0"] ?? Input.neutral, Pad.Zoom))
      expect(Math.max(...took.map(Math.abs))).toBe(1)
    }))))

  it("refuses a peer whose clock runs at another rate", () =>
    Effect.runPromise(Effect.gen(function*() {
      const outcome = yield* Effect.exit(Effect.scoped(Effect.gen(function*() {
        const host = yield* SessionHost.host(plan, {
          match: "harbor", signature: "link/1", authority: "1", dt: 1 / 60
        })
        const [link, remote] = yield* Transport.pair()
        yield* host.serve("0", remote)
        yield* SessionHost.join(RaceLogic, link, { match: "harbor", signature: "link/1", player: "0", dt: 1 / 30 })
      })))
      expect(outcome._tag).toBe("Failure")
      expect(String(Cause.squash(Exit.isFailure(outcome) ? outcome.cause : Cause.empty))).toMatch(/seconds a tick/)
    })))
})

describe("a frame folded from two samples", () => {
  const press = { held: true, pressed: true }
  const hold = { held: true, pressed: false }

  it("keeps the later hold and a press of either sample", () => {
    expect(Input.merge({ actions: { go: press }, groups: [], messages: [] }, {
      actions: {}, groups: [], messages: []
    }).actions["go"]).toEqual({ held: false, pressed: true })
    expect(Input.merge({ actions: { go: hold }, groups: [], messages: [] }, {
      actions: { go: press }, groups: [], messages: []
    }).actions["go"]).toEqual({ held: true, pressed: true })
    expect(Input.merge({ actions: { steer: 0.5 }, groups: [], messages: [] }, {
      actions: { steer: -1 }, groups: [], messages: []
    }).actions["steer"]).toBe(-1)
  })

  it("carries every choice in the order they were made, and what it holds beside one", () => {
    const wave = (by: number) => Input.raise(Input.neutral, Pad.Wave({ by }))
    const id = Pad.Wave.id
    expect(Input.merge(wave(1), wave(2)).actions[id]).toEqual([{ by: 1 }, { by: 2 }])
    expect(Input.merge(wave(1), Input.neutral).actions[id]).toEqual([{ by: 1 }])
    expect(Input.merge(Input.neutral, wave(2)).actions[id]).toEqual([{ by: 2 }])
    expect(Input.predict(wave(1))).toEqual(Input.neutral)
  })

  it("carries every press group and every message once", () => {
    const folded = Input.merge(
      { actions: {}, groups: [["Ui.Confirm", "Sail.Boost"]], messages: [{ to: "a", tag: "A" }] },
      { actions: {}, groups: [], messages: [{ to: "b", tag: "B" }] }
    )
    expect(folded.groups).toEqual([["Ui.Confirm", "Sail.Boost"]])
    expect(folded.messages).toEqual([{ to: "a", tag: "A" }, { to: "b", tag: "B" }])
    // A doubled tick repeats the hold and nothing else, which is what keeps one tap one press.
    expect(Input.predict(folded)).toEqual(Input.neutral)
  })
})
