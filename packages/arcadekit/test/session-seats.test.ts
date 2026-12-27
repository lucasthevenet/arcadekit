/** Who is in a match over its time: nobody at first, somebody who takes a place that was left, and one whose link is gone. */
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { joinHost, many, openHost } from "./hosting.ts"

const Pad = Input.actions("Seats", { Go: Input.button() })
const PadKeys = Input.bind(Pad, { Go: [Input.key("KeyG")] })

class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const steps = yield* Node.state(0), ticks = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      if ((yield* Player.of(player).read(Pad)).Go) yield* steps.update(n => n + 1)
    }))
    return { run: Effect.all({ player: Effect.succeed(player), steps: steps.get, ticks: ticks.get }) }
  })
}) {}

class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*() {
    const runners = yield* Node.group("Runners", Runner)
    const ticks = yield* Node.state(0)
    yield* Node.connect(Player.joined, ({ id: player }) => runners.spawn({ player }))
    yield* Node.connect(Player.left, ({ id: player }) => runners.free(runner => runner.player === player))
    yield* Node.process(ticks.update(n => n + 1))
    return { ticks: ticks.get, runs: Effect.flatMap(runners.all, all => Effect.forEach(all, runner => runner.run)) }
  })
}) {}
const Fields = Node.simulation(Field, { input: [Pad] })

const open = (seats: number, maxPlayers?: number) =>
  openHost(many(Fields, { room: "field", seats }), maxPlayers === undefined ? {} : { maxPlayers })

type Host = Effect.Success<ReturnType<typeof open>>
/** Who runs in the game itself, which is what a peer's own copy would show. */
const runners = ({ session }: Host) => session.read(field => field.runs).map(({ player }) => player)

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: () => Effect.map(Session.add("Field", Fields, { at: Session.room("field") }), field => ({ field }))
}) {}

/** A room that gives this machine one player of a match for two. */
const room = (key: string) =>
  Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* open(2)
        yield* host.meet(key, there)
        return here
      })
  }))

const holding: Input.Frame = { actions: { [Pad.Go.id]: { held: true, pressed: false } }, groups: [] }

describe("the players of a session", () => {
  it("are there before anyone has come, and a spectator sees who comes", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(0, 2)
      const [here, there] = yield* Transport.pair()
      yield* host.serve(null, there)
      const watching = yield* joinHost(Fields, here, { match: "field" })
      for (let i = 0; i < 3; i++) yield* Effect.orDie(host.advance())
      expect(host.session.confirmed.tick).toBe(3)
      expect(runners(host)).toEqual([])
      yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      expect(runners(host)).toEqual(["0"])
      yield* Effect.yieldNow
      yield* Effect.orDie(watching.settle)
      expect(watching.session.confirmed.roster).toEqual(["0"])
    }))))

  it("leave nothing behind for whoever comes next", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(1, 2)
      const [here, there] = yield* Transport.pair()
      yield* host.serve("ada", there)
      yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      for (let tick = 2; tick < 12; tick++) yield* here.send(host.wire.input("field", tick, { "1": holding }))
      while ((host.peers.find(({ player }) => player === "1")?.received ?? 0) < 10) yield* Effect.yieldNow
      yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      expect(host.session.read(field => field.runs)[1]).toMatchObject({ player: "1", steps: 1 })
      // The place is taken again before the match ran another tick, by somebody who has sent nothing yet.
      yield* host.leave("ada")
      const [, again] = yield* Transport.pair()
      yield* host.serve("bo", again)
      for (let i = 0; i < 9; i++) yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      expect(host.session.read(field => field.runs)).toMatchObject([{ player: "0" }, { player: "2", steps: 0, ticks: 8 }])
    }))))

  it("do nothing more that their link sent ahead before it broke", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* openHost(many(Fields, { room: "field", seats: 2 }), { confirmationDelay: 6 })
      const seen: number[][] = []
      const steps = () => host.session.read(field => field.runs).map(({ steps }) => steps)
      yield* Effect.scoped(Effect.gen(function*() {
        const [here, link] = yield* Transport.pair()
        yield* host.serve("1", link)
        yield* here.send(host.wire.input("field", 1, { "1": holding }))
        for (let tick = 5; tick < 12; tick++) yield* here.send(host.wire.input("field", tick, { "1": holding }))
        while ((host.peers.find(({ player }) => player === "1")?.received ?? 0) < 8) yield* Effect.yieldNow
        for (let i = 0; i < 3; i++) yield* Effect.orDie(host.advance({ "0": Input.neutral }))
        seen.push([...steps(), host.session.confirmed.tick])
      }))
      for (let i = 0; i < 12; i++) {
        yield* Effect.orDie(host.advance({ "0": Input.neutral }))
        seen.push([...steps(), host.session.confirmed.tick])
      }
      // What they were still to do is taken back at once, and the ticks that waited for them are confirmed.
      expect(seen[0]).toEqual([0, 2, 1])
      expect(seen.slice(1)).toEqual(Array.from({ length: 12 }, (_, i) => [0, 0, 4 + i]))
    }))))

  it("hold nobody up while their link is gone", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* open(2)
      yield* Effect.scoped(Effect.gen(function*() {
        const [, link] = yield* Transport.pair()
        yield* host.serve("1", link)
        yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      }))
      const was = host.session.confirmed.tick
      for (let i = 0; i < 10; i++) yield* Effect.orDie(host.advance({ "0": Input.neutral }))
      expect(host.session.confirmed.tick).toBe(was + 10)
      expect([...host.members].sort()).toEqual(["0", "1"])
      expect(host.session.confirmed.players).toMatchObject([{ id: "0", here: true }, { id: "1", here: false }])
    }))))

  it("are named to a page, with the one it plays", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Lobby, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      yield* story.tick()
      // The match has two players. This machine plays one of them, and only that one is its own.
      expect(yield* story.read(({ field }) => field.players)).toMatchObject([{ id: "0", slot: 0 }, { id: "1", slot: 1 }])
      expect(yield* story.read(({ field }) => field.mine)).toEqual([{ seat: 0, player: { id: "1", slot: 1 } }])
    })).pipe(Effect.provide(room("1")))))
})
