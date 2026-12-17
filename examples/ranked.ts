import { Context, Effect, Schema } from "effect"
import { Simulation, Policy } from "arcadekit"
import { Finished, Race } from "./race.ts"

export class Unavailable extends Schema.TaggedError<Unavailable>()(
  "Unavailable", { reason: Schema.String }
) {}

export class Scores extends Context.Service<Scores, {
  readonly submit: (result: {
    readonly runId: string
    readonly ticks: number
    readonly key: string
  }) => Effect.Effect<void, Unavailable>
}>()("relay/Scores") {}

const SubmitResult = Policy.on(Race, Finished, {
  owner: "match", delivery: "confirmed", role: "authority"
}).make(({ event, props }) =>
  Effect.gen(function*() {
    const scores = yield* Scores
    yield* scores.submit({
      runId: props.runId, ticks: event.ticks,
      key: "race-result/" + props.runId
    })
  })
)

export const Ranked = Simulation.fromScene(Race).pipe(Simulation.withPolicy(SubmitResult))
