import { Mode, Node, Seat, Session } from "arcadekit"
import { Effect } from "effect"
import { Audio } from "arcadekit/audio"
import { Boosted, Countdown, Finished, Impact } from "../race/craft.ts"
import { RaceGame } from "../race/race.ts"
import { World } from "../world/world.ts"
import { clips } from "./clips.ts"
import { Help, Menu } from "./menu.ts"

// One attempt at the race, from the grid to the results. A restart is a new one.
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
        yield* Audio.Sound.add("Parade", { clip: clips.menu, loop: true, gain: 0.16, fade: 1100 })
        yield* Help.add("Help")
        yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), () => closed.emit("again"))
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => closed.emit("leave"))
      })
    }))
    const racing = Effect.map(phase.now, now => now === "race")
    const race = yield* Session.add("Race", RaceGame, { frozen: Effect.map(racing, racing => !racing) })
    yield* World.add("World", { race })

    // Both loops hold their place while the race stands still.
    const loop = { loop: true, playing: racing } as const
    yield* Audio.Sound.add("Turbine", { ...loop, clip: clips.turbine, gain: 0.63, fade: 350 })
    yield* Audio.Sound.add("Music", { ...loop, clip: clips.music, gain: 0.26, fade: 600 })
    yield* Audio.cue(race.heard(Boosted), clips.rush, { gain: 0.8 })
    yield* Audio.cue(race.heard(Impact), clips.impact, { gain: 1.2 })
    yield* Audio.cue(race.heard(Countdown), clips.signal, ({ seconds }) => ({
      gain: 3,
      rate: seconds === 0 ? 1.5 : 1
    }))
    yield* Audio.cue(race.heard(Finished), clips.signal, { gain: 3, rate: 1.5 })
    yield* Node.connect(
      race.heard(Finished),
      Effect.fn(function* ({ ticks }) {
        yield* phase.go("results")
        yield* finished.emit(ticks)
      })
    )
    return { race, phase: phase.now, finished, closed }
  })
}) {}
