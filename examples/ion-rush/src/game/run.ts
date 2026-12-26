import { Node, Session } from "arcadekit"
import { Effect } from "effect"
import { Boosted, Countdown, Finished, Impact } from "../race/craft.ts"
import { RaceGame } from "../race/race.ts"
import { World } from "../world/world.ts"
import { Platform } from "./platform.ts"

// One attempt at the race, from the grid to the results. A restart is a new one.
// It hears confirmed messages only, so no cue ever plays for a guess.
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function* () {
    const phase = yield* Node.state<"race" | "pause" | "results">("race")
    const race = yield* Session.add("Race", Session.local(RaceGame), {
      frozen: Effect.map(phase.get, now => now !== "race")
    })
    yield* World.add("World", { race })
    const finished = yield* Node.signal<number>()
    const cue = (name: "rush" | "signal" | "impact", rate?: number) =>
      Node.fork(Platform.use(platform => platform.sound(name, rate)))

    yield* Node.connect(race.heard(Boosted), () => cue("rush"))
    yield* Node.connect(race.heard(Impact), () => cue("impact"))
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => cue("signal", seconds === 0 ? 1.5 : 1))
    yield* Node.connect(
      race.heard(Finished),
      Effect.fnUntraced(function* ({ ticks }) {
        yield* phase.set("results")
        yield* cue("signal", 1.5)
        yield* finished.emit(ticks)
      })
    )
    return { race, phase: phase.get, finished, pause: phase.set("pause"), resume: phase.set("race") }
  })
}) {}
