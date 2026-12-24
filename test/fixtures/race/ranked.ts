import { Context, Effect, Schema } from "effect"
import { Policy, Session } from "arcadekit"
import { Finished, Race, RaceLogic } from "./race.ts"

export class Unavailable extends Schema.TaggedError<Unavailable>()(
  "Unavailable", { reason: Schema.String }
) {}

export class Scores extends Context.Service<Scores, {
  readonly submit: (result: {
    readonly runId: string
    readonly ticks: number
    readonly key: string
  }) => Effect.Effect<void, Unavailable>
}>()("race/Scores") {}

/** Runs once per confirmed finish, on the machine that owns the match. The race never waits for it or knows it. */
export const submitResult = Policy.onConfirmed(Race, Finished).make(({ message }) =>
  Effect.gen(function*() {
    const scores = yield* Scores
    yield* scores.submit({ runId: message.runId, ticks: message.ticks, key: "race-result/" + message.runId })
    return []
  })
)

/** A race whose result is submitted. An unranked one is the same session without the policy. */
export const ranked = (runId: string) =>
  Session.run(Session.local(RaceLogic, { props: { runId } }), { policies: [submitResult] })
