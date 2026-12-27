import { Mode, Node, Seat, Session } from "arcadekit"
import { Effect } from "effect"
import { Finished } from "../race/craft.ts"
import { RaceGame } from "../race/race.ts"
import { World } from "../world/world.ts"
import { Help, Menu } from "./menu.ts"
import { Clips, Music, RaceSounds } from "./sounds.ts"
import { Audio } from "../../audio.ts"

// One attempt at the race, from the grid to the results. A restart is a new one.
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.gen(function* () {
    const finished = yield* Node.signal<number>()
    const closed = yield* Node.signal<"again" | "leave">()
    const phase = yield* Mode.make<{ race: void; pause: void; results: void }>()("Phase", "race", phase => ({
      race: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("pause")),
      pause: Effect.gen(function* () {
        yield* Help.add("Help")
        yield* Audio.mix(Music, { mute: true, fade: "150 millis" })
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
    yield* RaceSounds.add("Sounds", { race })
    yield* Audio.Sound.add("Music", {
      sound: Clips.music,
      bus: Music,
      playing: Effect.map(phase.now, now => now !== "results"),
      fade: "600 millis"
    })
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
