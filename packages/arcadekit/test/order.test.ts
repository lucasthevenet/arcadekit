/** What a player does reaches the game once and in the order in which it was sent, however late its frames come. */
import { Context, Effect, Exit, Fiber, Schema, Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player } from "arcadekit"
import { Room } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { compiledOf } from "../dist/internal/kernel/game.js"
import { attend } from "../dist/server/attend.js"
import { greeting } from "./fixtures/greeting.ts"
import { joinHost, many, openHost } from "./hosting.ts"

const Pad = Input.actions("Order", { Take: Input.button(), Drop: Input.button() })
class Say extends Message.player("Order.Say", { n: Schema.Int }) {}

class Log extends Node.Service<Log>()("Log", {
  make: Effect.gen(function*() {
    const all = yield* Node.state<readonly string[]>([])
    const note = (line: string) => all.update(lines => [...lines, line])
    yield* Node.connect(Player.anyone.told(Say), ({ data }) => note(`say ${data.n}`))
    yield* Node.connect(Player.anyone.pressed(Pad.Take), () => note("take"))
    yield* Node.connect(Player.anyone.pressed(Pad.Drop), () => note("drop"))
    return { all: all.get }
  })
}) {}
const games = {
  players: Node.simulation(Log, { input: [Pad], players: 1, accepts: [Say] }),
  server: Node.simulation(Log, { input: [Pad], players: 1, accepts: [Say], authority: "server" })
}

const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })

function generator(seed: number) {
  let state = seed
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  return { next, below: (limit: number) => Math.floor(next() * limit) }
}

/** A gun, and a menu that takes the button of the gun as soon as it is open. */
class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.gen(function*() {
    const chosen = yield* Node.state(0)
    yield* Player.anyone.capture([Pad.Drop])
    yield* Node.connect(Player.anyone.pressed(Pad.Drop), () => chosen.update(n => n + 1))
    return { chosen: chosen.get }
  })
}) {}
class Armed extends Node.Service<Armed>()("Armed", {
  make: Effect.gen(function*() {
    const fired = yield* Node.state(0), menus = yield* Node.group("Menus", Menu)
    yield* Node.connect(Player.anyone.pressed(Pad.Drop), () => fired.update(n => n + 1))
    yield* Node.connect(Player.anyone.pressed(Pad.Take), () => menus.spawn())
    return { now: Effect.all({ fired: fired.get, chosen: Effect.flatMap(menus.all, Effect.forEach(({ chosen }) => chosen)) }) }
  })
}) {}

/** What a page did, by what its packets say, and what of that the game heard. The room and the page both stall at random. */
const match = (authority: keyof typeof games, reorder: boolean, seed: number, often = 0.3) => Effect.gen(function*() {
  const game = games[authority], random = generator(seed)
  const room = yield* Room.open(game, { name: "order" })
  const link = yield* TestNetwork.pair({ capacity: 4096, latency: 1, seed })
  yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller))))
  const sent: string[] = []
  const client: TestNetwork.Endpoint = {
    ...link.client,
    send: packet => Effect.suspend(() => {
      const { _tag, frames = {} } = JSON.parse(String(packet)) as { readonly _tag: string; readonly frames?: Record<string, Input.Frame> }
      if (_tag === "Input") for (const { actions } of Object.values(frames)) for (const [id, entry] of Object.entries(actions)) {
        if (Array.isArray(entry)) sent.push(...entry.map(({ n }) => `say ${n}`))
        else if (typeof entry === "object" && "pressed" in entry && entry.pressed) sent.push(id === Pad.Take.id ? "take" : "drop")
      }
      return link.client.send(packet)
    })
  }
  yield* client.send(greeting(game, "order", { rules: compiledOf(game).version }))
  const coming = yield* Effect.forkScoped(authority === "server"
    ? Effect.map(attend(game, client, Context.empty(), { match: "order" }), page => (frame: Input.Frame) => page.advance([frame]))
    : Effect.map(joinHost(game, client, { match: "order" }), page => (frame: Input.Frame) => page.advance(frame)))
  for (let i = 0; i < 8; i++) {
    link.advance()
    yield* settle
    yield* room.advance
    yield* settle
  }
  const advance = yield* Fiber.join(coming)
  let did = 0, roomWaits = 0, pageWaits = 0
  const beat = (rough: boolean) => Effect.gen(function*() {
    if (rough && roomWaits === 0 && random.next() < 0.02) roomWaits = random.below(15)
    if (rough && pageWaits === 0 && random.next() < 0.02) pageWaits = random.below(15)
    if (pageWaits > 0) pageWaits--
    else {
      const act = !rough || random.next() > often ? undefined : [new Say({ n: did }), Pad.Take, Pad.Drop][did++ % 3]
      yield* advance(act === undefined ? Input.neutral : Input.raise(Input.neutral, act))
    }
    yield* settle
    if (roomWaits > 0) roomWaits--
    else yield* room.advance
    yield* settle
    link.advance()
    yield* settle
  })
  link.shape({ latency: 1, upstream: { latency: 2, jitter: 2, reorder } })
  for (let i = 0; i < 1_000; i++) yield* beat(true)
  link.shape({ latency: 1 })
  for (let i = 0; i < 100; i++) yield* beat(false)
  return { sent, heard: yield* room.read(log => log.all) }
}).pipe(Effect.scoped)

describe("what a player does on a bad link", () => {
  for (const authority of ["players", "server"] as const) for (const reorder of [false, true]) {
    it.effect(`is heard once and in order with authority "${authority}"${reorder ? ", when packets overtake each other" : ""}`, () =>
      Effect.gen(function*() {
        for (let seed = 1; seed <= 4; seed++) {
          const { sent, heard } = yield* match(authority, reorder, seed)
          expect(sent.length).toBeGreaterThan(200)
          expect(heard, `seed ${seed}`).toEqual(sent)
        }
      }), 60_000)
  }
})

/** A match twenty ticks on, and a link to it that says what the test wants it to say. */
const opening = (grace: number) => Effect.gen(function*() {
  const host = yield* openHost(many(games.players, { room: "order", seats: 1 }), { confirmationDelay: 4, grace })
  const enter = Effect.gen(function*() {
    const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
    const [here, there] = yield* Scope.provide(Transport.pair({ capacity: 4096 }), scope)
    yield* Scope.provide(host.serve("0", there), scope)
    const send = (tick: number, act?: Parameters<typeof Input.raise>[1], after?: number) => Effect.andThen(
      here.send(host.wire.input("order", tick, { "0": act ? Input.raise(Input.neutral, act) : Input.neutral }, [], after)), settle)
    return { send, leave: Scope.close(scope, Exit.void) }
  })
  const run = (ticks: number) => Effect.gen(function*() { for (let i = 0; i < ticks; i++) yield* host.advance() })
  const heard = () => host.session.read(log => log.all)
  const link = yield* enter
  yield* link.send(1)
  yield* run(20)
  return { ...link, enter, run, heard, host, at: () => host.session.progress() }
})
const opened = opening(Infinity)
const say = (n: number) => new Say({ n })

describe("what a player did in a frame that came too late", () => {
  it.effect("is heard before what they did in the frames behind it", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    const { confirmed } = at()
    yield* send(confirmed - 1, Pad.Take)
    yield* send(confirmed, say(1))
    yield* send(confirmed + 1, Pad.Drop)
    yield* send(confirmed + 2, Pad.Take)
    yield* run(20)
    expect(heard()).toEqual(["take", "say 1", "drop", "take"])
  }))

  it.effect("is heard first also when a newer frame was here before it", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    const { confirmed } = at()
    yield* send(confirmed + 1, say(2), confirmed)
    yield* run(10)
    expect(heard()).toEqual([])
    yield* send(confirmed, say(1))
    yield* run(1)
    expect(heard()).toEqual(["say 1", "say 2"])
  }))

  it.effect("holds up nobody for ever when it never comes", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    const { confirmed } = at()
    yield* send(confirmed + 1, say(2), confirmed)
    yield* run(590)
    expect(heard()).toEqual([])
    yield* run(20)
    expect(heard()).toEqual(["say 2"])
  }))

  it.effect("does not leave a game behind in which a player says something in every tick", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    const { confirmed, predicted } = at()
    const first = confirmed - 3
    for (let tick = first; tick <= predicted; tick++) yield* send(tick, say(tick))
    for (let tick = predicted + 1; tick <= predicted + 20; tick++) {
      yield* send(tick, say(tick))
      yield* run(1)
      expect(heard()).toEqual(Array.from({ length: tick - first + 1 }, (_, i) => `say ${first + i}`))
    }
  }))

  it.effect("is heard before what they do over a new link", () => Effect.gen(function*() {
    const { send, leave, enter, run, heard, at } = yield* opened
    const { confirmed } = at()
    yield* send(confirmed - 1, Pad.Take)
    yield* send(confirmed, Pad.Take)
    yield* leave
    const again = yield* enter
    yield* again.send(at().confirmed + 1, Pad.Drop)
    yield* run(20)
    expect(heard()).toEqual(["take", "take", "drop"])
  }))

  it.effect("takes along nothing that their link sent ahead", () => Effect.gen(function*() {
    const { send, leave, run, heard, at } = yield* opened
    const { confirmed, predicted } = at()
    yield* send(confirmed, Pad.Take)
    yield* send(predicted + 3, Pad.Drop)
    yield* leave
    yield* run(20)
    expect(heard()).toEqual(["take"])
  }))

  it.effect("is over before the next press is heard, so a menu that it opens takes that", () => Effect.gen(function*() {
    const host = yield* openHost(many(Node.simulation(Armed, { input: [Pad], players: 1 }), { room: "armed", seats: 1 }))
    const [here, there] = yield* Transport.pair()
    yield* host.serve("0", there)
    const press = (tick: number, act?: typeof Pad.Take | typeof Pad.Drop) =>
      here.send(host.wire.input("armed", tick, { "0": act ? Input.raise(Input.neutral, act) : Input.neutral }))
    yield* press(1)
    yield* settle
    for (let i = 0; i < 20; i++) yield* host.advance()
    const confirmed = host.session.confirmed.tick
    yield* press(confirmed - 1, Pad.Take)
    yield* press(confirmed, Pad.Drop)
    yield* settle
    for (let i = 0; i < 10; i++) yield* host.advance()
    expect(host.session.read(armed => armed.now)).toEqual({ fired: 0, chosen: [1] })
  }))

  it.effect("waits for no packet that came too early to count", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    const { confirmed } = at()
    yield* send(confirmed + 13, say(1))
    yield* run(5)
    yield* send(confirmed + 14, say(2), confirmed + 13)
    yield* run(20)
    expect(heard()).toEqual(["say 2"])
  }))

  it.effect("still happens when the player leaves at once", () => Effect.gen(function*() {
    const { send, leave, run, heard, at } = yield* opening(0)
    const { confirmed } = at()
    yield* send(confirmed, say(1))
    yield* send(confirmed + 1, say(2))
    yield* leave
    yield* run(10)
    expect(heard()).toEqual(["say 1", "say 2"])
  }))

  it.effect("lets in the one that all others wait for", () => Effect.gen(function*() {
    const { send, run, heard, at } = yield* opened
    yield* run(20)
    const first = at().confirmed - 14
    for (let n = 1; n <= 12; n++) yield* send(first + n, say(n), first + n - 1)
    yield* send(first, say(0))
    yield* run(20)
    expect(heard()).toEqual(Array.from({ length: 13 }, (_, n) => `say ${n}`))
  }))

  it.effect("fits into a commit, however long the messages are", () => Effect.gen(function*() {
    const host = yield* openHost(many(games.players, { room: "order", seats: 1 }))
    const [here, there] = yield* Transport.pair()
    yield* host.serve("0", there)
    yield* here.send(host.wire.input("order", 1, { "0": Input.neutral }))
    yield* settle
    for (let i = 0; i < 20; i++) yield* host.advance()
    const { tick } = host.session.confirmed, long = { actions: { Forged: ["x".repeat(60_000)] }, groups: [] }
    for (const at of [tick - 2, tick - 1, tick]) yield* here.send(host.wire.input("order", at, { "0": long }))
    yield* settle
    for (let i = 0; i < 20; i++) yield* host.advance()
    const sizes = host.session.line.confirmedInputs.map(({ frames }) => JSON.stringify(frames).length)
    expect(sizes.filter(size => size > 60_000)).toHaveLength(3)
    expect(Math.max(...sizes)).toBeLessThan(65_536)
  }))
})
