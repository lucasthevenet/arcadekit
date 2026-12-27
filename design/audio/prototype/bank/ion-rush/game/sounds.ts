import { Node, type Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Effect } from "effect"
import { Boosted, Countdown, Finished, Impact } from "../race/craft.ts"
import type { RaceGame } from "../race/race.ts"
import { Audio } from "../../audio.ts"

export const Clips = Asset.bundle("ion-rush", {
  signal: Asset.sound("./signal.mp3"),
  rush: Asset.sound("./rush.mp3"),
  impact: Asset.sound("./impact.mp3"),
  turbine: Asset.sound("./turbine.mp3"),
  music: Asset.sound("./music.mp3")
})
export const Music = Audio.bus("music", { gain: 0.26 })

const Cues = Audio.sounds({
  signal: { sound: Clips.signal, gain: 3 },
  rush: { sound: Clips.rush, gain: 0.8 },
  impact: { sound: Clips.impact, gain: 1.2 }
})
export const Engine = Audio.sounds({
  turbine: { sound: Clips.turbine, loop: true, gain: 0.63, distance: 12, fade: "350 millis" }
})
export const Songs = Audio.sounds({ race: { sound: Clips.music, loop: true, bus: Music, fade: "600 millis" } }, "race")

// What a race sounds like. It hears confirmed messages only, so no cue ever
// plays for a guess.
export class RaceSounds extends Node.Service<RaceSounds>()("RaceSounds", {
  make: Effect.fn(function* ({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const cues = yield* Audio.add("Cues", Cues)
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => cues.play("signal", { rate: seconds === 0 ? 1.5 : 1 }))
    yield* Node.connect(race.heard(Boosted), () => cues.play("rush"))
    yield* Node.connect(race.heard(Impact), () => cues.play("impact"))
    yield* Node.connect(race.heard(Finished), () => cues.play("signal", { rate: 1.5 }))
  })
}) {}
