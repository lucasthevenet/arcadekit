import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Story } from "arcadekit/testing"

/** The result of a policy, which only the session authority may submit. Every peer replays it from the recording. */
class Verdict extends Message.authority("Verdict", { ok: Schema.Boolean }) {}

const Judge = Scene.simulation({
  name: "Judge",
  model: Schema.Struct({ ok: Schema.Boolean }),
  accepts: [Verdict]
})

const JudgeLogic = Judge.logic({
  init: () => ({ ok: false }),
  on: { Verdict: ($, { ok }) => $.evolve({ ok }) }
})

const one = Player.Id.make("one")
const two = Player.Id.make("two")

describe("Message.authority", () => {
  /** A frame can hold anything a peer cares to write, so what it may say is decided where the scene hears it. */
  const saying = (body: Schema.Json): Input.Frame =>
    ({ ...Input.neutral, messages: [{ to: "Judge", tag: "Verdict", body }] })
  const open = (role: "authority" | "client") => Effect.gen(function*() {
    const game = yield* Session.run(Session.online(JudgeLogic, { room: "court", seats: 2 }), { role, authority: two })
    game.line.enroll(1, [one, two])
    return game
  })

  it.effect("accepts a policy result from the authority and from nobody else", () => Effect.gen(function*() {
    const game = yield* open("authority")
    yield* game.tick({ [one]: saying({ _tag: "Verdict", ok: true }), [two]: Input.neutral })
    expect(game.model(Judge)).toEqual({ ok: false })

    game.submit(Judge, new Verdict({ ok: true }))
    yield* game.tick({ [one]: Input.neutral, [two]: Input.neutral })
    expect(game.model(Judge)).toEqual({ ok: true })
  }))

  it.effect("drops a result that does not fit its schema and goes on with the tick", () => Effect.gen(function*() {
    const game = yield* open("authority")
    // A field missing, another message's body, and a body that is not even an object.
    for (const body of [{ _tag: "Verdict" }, { _tag: "Appeal" }, null, 7, "Verdict", [[]]]) {
      yield* game.tick({ [one]: Input.neutral, [two]: saying(body) })
    }
    expect(game.state.tick).toBe(6)
    expect(game.model(Judge)).toEqual({ ok: false })
  }))

  it.effect("lets no machine but the authority send one", () => Effect.gen(function*() {
    const game = yield* open("client")
    expect(() => game.submit(Judge, new Verdict({ ok: true }))).toThrow(/authority/)
    // A story plays the authority itself, so a test can hand a scene the answer a policy would give, players or none.
    for (const roster of [[one], []]) {
      const story = yield* Story.simulate(JudgeLogic, { roster })
      story.submit(Judge, new Verdict({ ok: true }))
      story.tick()
      expect(story.model(Judge)).toEqual({ ok: true })
    }
  }))
})
