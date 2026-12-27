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

// What a race sounds like. It hears confirmed messages only, so no cue ever
// plays for a guess.
export class RaceSounds extends Node.Service<RaceSounds>()("RaceSounds", {
  make: Effect.fn(function* ({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const signal = yield* Audio.Sound.add("Signal", { sound: Clips.signal, gain: 3 })
    const rush = yield* Audio.Sound.add("Rush", { sound: Clips.rush, gain: 0.8 })
    const impact = yield* Audio.Sound.add("Impact", { sound: Clips.impact, gain: 1.2 })
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => signal.play({ rate: seconds === 0 ? 1.5 : 1 }))
    yield* Node.connect(race.heard(Boosted), () => rush.play())
    yield* Node.connect(race.heard(Impact), () => impact.play())
    yield* Node.connect(race.heard(Finished), () => signal.play({ rate: 1.5 }))
  })
}) {}
