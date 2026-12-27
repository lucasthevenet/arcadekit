/** A session that runs for hours must hold no more than one that just started. */
import { Effect, Schema, SchemaGetter } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many, shared } from "./hosting.ts"

class Ticked extends Message.make("Ticked", {}) {}

class Counter extends Node.Service<Counter>()("Counter", {
  make: Effect.fnUntraced(function*() {
    const n = yield* Node.state(0)
    yield* Node.process(Effect.andThen(n.update(n => n + 1), Node.announce(new Ticked())))
    return { n: n.get }
  })
}) {}
const Game = Node.simulation(Counter, { emits: [Ticked] })

describe("bounded memory", () => {
  it("keeps only the retained window of confirmed input and fingerprints", () =>
    Effect.runPromise(Effect.gen(function*() {
      const session = yield* shared(many(Game, { room: "counter" }), { role: "authority", retain: 4, checkpointInterval: 1 })
      for (let i = 0; i < 40; i++) yield* session.tick({ "0": Input.neutral })
      const { line } = session
      expect(line.confirmed.tick).toBe(40)
      expect(line.confirmedInputs.length).toBe(4)
      // The newest ticks answer; the oldest have been forgotten, and asking for one is not an error.
      expect(line.inputAt(40)).toBeDefined()
      expect(line.inputAt(37)).toBeDefined()
      expect(line.inputAt(36)).toBeUndefined()
      expect(line.inputAt(1)).toBeUndefined()
      expect(line.fingerprint(40)).toBeDefined()
      expect(line.fingerprint(1)).toBeUndefined()
      // An unknown tick is not an answer, so a peer that is far behind cannot force a desync.
      expect(() => line.verify(1, "nonsense")).not.toThrow()
      expect(() => line.verify(40, "nonsense")).toThrow()
    })))

  it("fingerprints no session that has no peer, because one costs a whole checkpoint", () =>
    Effect.runPromise(Effect.gen(function*() {
      let saved = 0
      const weighed = Schema.Int.pipe(Schema.decodeTo(Schema.Int, {
        decode: SchemaGetter.passthrough(),
        encode: SchemaGetter.transform(n => { saved++; return n })
      }))
      class Weighty extends Node.Service<Weighty>()("Weighty", {
        make: () => Effect.asVoid(Node.state(0, { schema: weighed }))
      }) {}
      const Scale = Node.simulation(Weighty)
      const count = (opened: Effect.Effect<Session.Running, Session.InvalidCheckpoint>) => Effect.gen(function*() {
        const session = yield* opened
        const before = saved
        for (let i = 0; i < 120; i++) yield* session.tick({ "0": Input.neutral })
        return saved - before
      })
      expect(yield* count(Session.run(Scale))).toBe(0)
      expect(yield* count(shared(many(Scale, { room: "scale" }), { role: "authority" }))).toBeGreaterThan(0)
    })))

  it("hands each confirmed fact to the page exactly once and keeps none after", () =>
    Effect.runPromise(Effect.gen(function*() {
      const session = yield* Session.run(Game)
      yield* session.tick({})
      yield* session.tick({})
      expect(session.heard.length).toBe(2)
      expect(session.drain().length).toBe(2)
      expect(session.heard.length).toBe(0)
      expect(session.drain().length).toBe(0)
      yield* session.tick({})
      expect(session.drain().length).toBe(1)
    })))

  it("delivers what a session announced to the page around it exactly once", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Shell extends Node.Service<Shell>()("Shell", {
        make: Effect.fnUntraced(function*() {
          const match = yield* Session.add("Match", Game)
          const heard = yield* Node.state(0)
          yield* Node.connect(match.heard(Ticked), () => heard.update(n => n + 1))
          return { heard: heard.get }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Shell, h => h.div.children("shell")))
      yield* story.tick(120)
      expect(yield* story.look(Counter, counter => counter.n)).toBe(120)
      // One `Ticked` a tick. A fact handed out twice, or never dropped, would not give exactly 120.
      expect(yield* story.read(shell => shell.heard)).toBe(120)
    }))))
})
