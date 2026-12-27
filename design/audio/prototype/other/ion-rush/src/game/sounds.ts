import { Node, type Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Effect } from "effect"
import * as Audio from "../../../Audio.ts"
import { Boosted, Countdown, Finished, Impact } from "../race/craft.ts"
import { Pilot } from "../race/pilot.ts"
import type { RaceGame } from "../race/race.ts"

const clips = Asset.bundle("ion-rush", {
  signal: Asset.sound("./signal.mp3"),
  rush: Asset.sound("./rush.mp3"),
  impact: Asset.sound("./impact.mp3"),
  turbine: Asset.sound("./turbine.mp3"),
  music: Asset.sound("./music.mp3")
})

// It goes with the pilot, so it stands still while the race is frozen.
class Turbine extends Node.Service<Turbine>()("Turbine", {
  make: (_: Node.Observed<typeof Pilot>) =>
    Audio.Player.add("Turbine", { stream: Audio.loop(clips.turbine), autoplay: true, gain: 0.63, fade: "350 millis" })
}) {}

interface Props {
  readonly race: Session.MatchOf<typeof RaceGame>
  readonly frozen: Node.Reading<boolean>
}

// All that is heard of one attempt. It hears confirmed messages only, so no cue ever plays for a guess.
export class Sounds extends Node.Service<Sounds>()("Sounds", {
  make: Effect.fn(function* ({ race, frozen }: Props) {
    yield* Audio.Player.add("Music", {
      stream: Audio.loop(clips.music),
      autoplay: true,
      paused: frozen,
      gain: 0.26,
      fade: "600 millis"
    })
    yield* Node.follow(Pilot, Turbine, { in: race })

    const signal = yield* Audio.Player.add("Signal", { stream: clips.signal, gain: 3, polyphony: 2 })
    const rush = yield* Audio.Player.add("Rush", { stream: clips.rush, gain: 0.8, polyphony: 2 })
    const impact = yield* Audio.Player.add("Impact", { stream: clips.impact, gain: 1.2, polyphony: 2 })
    yield* Node.connect(race.heard(Boosted), () => rush.play())
    yield* Node.connect(race.heard(Impact), () => impact.play())
    yield* Node.connect(race.heard(Countdown), ({ seconds }) => signal.play({ rate: seconds === 0 ? 1.5 : 1 }))
    yield* Node.connect(race.heard(Finished), () => signal.play({ rate: 1.5 }))
  })
}) {}
