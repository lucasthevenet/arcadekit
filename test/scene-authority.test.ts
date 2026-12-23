import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Message, Player, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

/** The result of a policy, which only the session authority may submit. Every peer replays it from the recording. */
class Verdict extends Message.authority("Verdict", { input: { ok: Schema.Boolean } }) {}

const Judge = Scene.simulation({
  name: "Judge",
  model: Schema.Struct({ ok: Schema.Boolean }),
  messages: [Verdict]
})

const JudgeLogic = Judge.logic({
  init: () => ({ ok: false }),
  update: { Verdict: ($, { ok }) => $.evolve({ ok }) }
})

const one = Player.Id.make("one")
const two = Player.Id.make("two")

describe("Message.authority", () => {
  it.effect("accepts a policy result from the authority and from nobody else", () => Effect.gen(function*() {
    const story = yield* Story.simulate(JudgeLogic, { roster: [one, two], authority: two })

    story.submit(one, Judge, new Verdict({ ok: true }))
    story.tick()
    expect(story.model(Judge)).toEqual({ ok: false })

    story.submit(two, Judge, new Verdict({ ok: true }))
    story.tick()
    expect(story.model(Judge)).toEqual({ ok: true })
  }))
})
