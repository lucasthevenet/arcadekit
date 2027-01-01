/** What a player does reaches the game once and in the order in which it was sent, however late its frames come. */
import { Context, Effect, Fiber, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player } from "arcadekit"
import { Room } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { compiledOf } from "../dist/internal/kernel/game.js"
import { attend } from "../dist/server/attend.js"
import { greeting } from "./fixtures/greeting.ts"
import { joinHost } from "./hosting.ts"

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
