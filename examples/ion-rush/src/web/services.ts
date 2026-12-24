import { Effect } from "effect"
import { Audio } from "arcadekit/audio"
import { Asset } from "arcadekit/assets"
import type { Services } from "../game/game.ts"

const key = "ion-rush:solstice:v1"
function readBest() {
  try {
    const ticks = Number(localStorage.getItem(key))
    if (ticks > 0 && Number.isSafeInteger(ticks)) return ticks
  } catch {
    /* Storage may be unavailable in a private window. */
  }
  return null
}

const clips = Asset.bundle("ion-rush", {
  signal: Asset.sound("./signal.mp3"),
  rush: Asset.sound("./rush.mp3"),
  impact: Asset.sound("./impact.mp3"),
  turbine: Asset.sound("./turbine.mp3")
})

export const services = Effect.gen(function* () {
  const engine = yield* Audio.music
  const mixer = yield* Audio.Mixer
  const store = yield* Asset.Store
  const provide = Effect.provideService(Asset.Store, store)
  return {
    best: readBest(),
    save: ticks =>
      Effect.sync(() => {
        try {
          localStorage.setItem(key, String(ticks))
        } catch {
          /* Keep the in-memory record. */
        }
      }),
    mute: muted => mixer.mute("master", muted),
    engine: running =>
      running
        ? engine.transition(clips.turbine, { gain: 0.42, fadeMs: 350 }).pipe(
            provide,
            Effect.asVoid,
            Effect.catch(() => Effect.void)
          )
        : engine.stop,
    sound: (name, rate = 1) =>
      Audio.cue(clips[name], { rate, gain: 0.56 }).pipe(provide, Effect.provideService(Audio.Mixer, mixer))
  } satisfies Services
})
