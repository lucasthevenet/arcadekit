import { Mode, Node, Seat, Session } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Effect } from "effect"
import { Boosted, Countdown, Finished, Impact } from "../race/craft.ts"
import { RaceGame } from "../race/race.ts"
import { World } from "../world/world.ts"
import { Help, Menu } from "./menu.ts"
import { Cues, Engine, Soundtrack } from "./sounds.ts"

// One attempt at the race, from the grid to the results. A restart is a new one.
// It hears confirmed messages only, so no cue ever plays for a guess.
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.gen(function* () {
    const finished = yield* Node.signal<number>()
    const closed = yield* Node.signal<"again" | "leave">()
    const phase = yield* Mode.make<{ race: void; pause: void; results: void }>()("Phase", "race", phase => ({
      race: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("pause")),
      pause: Effect.gen(function* () {
        yield* Help.add("Help")
        yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), () => phase.go("race"))
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("race"))
      }),
      results: Effect.gen(function* () {
        yield* Help.add("Help")
        yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), () => closed.emit("again"))
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => closed.emit("leave"))
      })
    }))
    const race = yield* Session.add("Race", RaceGame, {
      frozen: Effect.map(phase.now, now => now !== "race")
    })
    yield* World.add("World", { race })
    // A paused race keeps the place in its loops, and goes on from there.
    const racing = Effect.map(phase.now, now => now === "race")
    yield* Audio.add("Engine", Engine, { playing: racing, fade: "350 millis" })
    yield* Audio.add("Music", Soundtrack, { playing: racing, fade: "600 millis" })
    const cues = yield* Audio.add("Cues", Cues)

    yield* Node.connect(race.heard(Boosted), () => cues.play("rush"))
    yield* Node.connect(race.heard(Impact), () => cues.play("impact"))
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => cues.play("signal", { rate: seconds === 0 ? 1.5 : 1 }))
    yield* Node.connect(
      race.heard(Finished),
      Effect.fn(function* ({ ticks }) {
        yield* phase.go("results")
        yield* cues.play("signal", { rate: 1.5 })
        yield* finished.emit(ticks)
      })
    )
    return { race, phase: phase.now, finished, closed }
  })
}) {}
