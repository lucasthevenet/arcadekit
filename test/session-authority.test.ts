/** What only the authority of a session may tell a game, such as the answer of a policy. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"

/** The result of a policy, which only the session authority may submit. Every peer replays it from the recording. */
class Verdict extends Message.authority("Verdict", { ok: Schema.Boolean }) {}

class Judge extends Node.Service<Judge>()("Judge", {
  make: Effect.fnUntraced(function*() {
    const ok = yield* Node.state(false)
    yield* Node.connect(Node.told(Verdict), verdict => ok.set(verdict.ok))
    return { ok: ok.get }
  })
}) {}
const Court = Node.simulation(Judge, { accepts: [Verdict] })

const one = Player.Id.make("one")
const two = Player.Id.make("two")

describe("Message.authority", () => {
  const open = (role: "authority" | "client") => Effect.gen(function*() {
    const game = yield* Session.run(Session.online(Court, { room: "court", seats: 2 }), { role })
    game.line.enroll(1, present([one, two]))
    return game
  })

  it.effect("tells a policy result to the game in the next tick", () => Effect.gen(function*() {
    const game = yield* open("authority")
    game.submit(new Verdict({ ok: true }))
    yield* game.tick({ [one]: Input.neutral, [two]: Input.neutral })
    expect(game.read(judge => judge.ok)).toBe(true)
  }))

  it.effect("drops a result that does not fit its schema and goes on with the tick", () => Effect.gen(function*() {
    const game = yield* open("authority")
    // A field missing, another message's body, and a body that is not even an object.
    for (const body of [{ _tag: "Verdict" }, { _tag: "Appeal" }, null, 7, "Verdict", [[]]]) {
      game.line.tell(game.state.tick + 1, [{ tag: "Verdict", body }])
      yield* game.tick({ [one]: Input.neutral, [two]: Input.neutral })
    }
    expect(game.state.tick).toBe(6)
    expect(game.read(judge => judge.ok)).toBe(false)
  }))

  it.effect("corrects a client that had already played the tick, and is never predicted", () => Effect.gen(function*() {
    const game = yield* open("client")
    for (let tick = 1; tick <= 3; tick++) game.line.advance()
    expect(game.read(judge => judge.ok)).toBe(false)
    game.line.tell(2, [{ tag: "Verdict", body: { _tag: "Verdict", ok: true } }])
    yield* game.confirm(3)
    expect(game.read(judge => judge.ok)).toBe(true)
    expect(game.progress()).toMatchObject({ rollbacks: 1, mispredicted: 1 })
    expect(game.line.confirmedInputs.map(({ told }) => told?.length)).toEqual([undefined, 1, undefined])
  }))

  it.effect("is recorded with its schema, so a replay hears what the match heard", () => Effect.gen(function*() {
    const fields = { coins: Schema.BigInt, limit: Schema.Number, lap: Schema.NumberFromString }
    class Paid extends Message.authority("Paid", fields) {}
    const account = Schema.Struct(fields)
    class Bank extends Node.Service<Bank>()("Bank", {
      make: Effect.fnUntraced(function*() {
        const last = yield* Node.state(Option.none<typeof account.Type>(), { schema: Schema.Option(account) })
        yield* Node.connect(Node.told(Paid), ({ coins, limit, lap }) => last.set(Option.some({ coins, limit, lap })))
        return { last: last.get }
      })
    }) {}
    const Game = Node.simulation(Bank, { accepts: [Paid] })
    const game = yield* Session.run(Session.local(Game), { record: true, checkpointInterval: 1 })
    const paid = { coins: 3n, limit: Infinity, lap: 2 }
    game.submit(new Paid(paid))
    yield* game.tick()
    expect(game.read(bank => bank.last)).toEqual(Option.some(paid))
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    expect((yield* Replay.verify(Game, tape)).read(bank => bank.last)).toEqual(Option.some(paid))
  }))

  it.effect("is refused where it is sent when no other machine could read it", () => Effect.gen(function*() {
    class Told extends Message.authority("Told", { what: Schema.Union([Schema.BigInt, Schema.String]) }) {}
    class Ear extends Node.Service<Ear>()("Ear", {
      make: Effect.fnUntraced(function*() {
        const heard = yield* Node.state("")
        yield* Node.connect(Node.told(Told), ({ what }) => heard.set(`${typeof what} ${what}`))
        return { heard: heard.get }
      })
    }) {}
    const game = yield* Session.run(Session.local(Node.simulation(Ear, { accepts: [Told] })))
    expect(() => game.submit(new Told({ what: 3n }))).toThrow(/same form in JSON/)
    game.submit(new Told({ what: "3" }))
    yield* game.tick()
    expect(game.read(ear => ear.heard)).toBe("string 3")
  }))

  it.effect("lets no machine but the authority send one", () => Effect.gen(function*() {
    const game = yield* open("client")
    expect(() => game.submit(new Verdict({ ok: true }))).toThrow(/authority/)
    // A story plays the authority itself, so a test can hand a game the answer a policy would give, players or none.
    for (const roster of [[one], []]) {
      const story = yield* Story.simulate(Court, { roster })
      story.submit(new Verdict({ ok: true }))
      story.tick()
      expect(story.read(judge => judge.ok)).toBe(true)
    }
  }))
})
