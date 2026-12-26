import { Effect, Layer } from "effect"
import { Audio } from "arcadekit/audio"
import { Asset } from "arcadekit/assets"
import { Platform } from "../game/platform.ts"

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
  turbine: Asset.sound("./turbine.mp3"),
  music: Asset.sound("./music.mp3")
})

const cueGain = { signal: 3, rush: 0.8, impact: 1.2 }

export const platform = Layer.effect(Platform)(Effect.gen(function* () {
  const engine = yield* Audio.music
  const soundtrack = yield* Audio.music
  const mixer = yield* Audio.Mixer
  const store = yield* Asset.Store
  const provide = Effect.provideService(Asset.Store, store)
  const mix = (active: boolean) =>
    Audio.snapshot(active ? { engine: 0.63, music: 0.26 } : { engine: 0, music: 0 }, 150).pipe(
      Effect.provideService(Audio.Mixer, mixer)
    )
  // Each loop can start as soon as its file decodes, even if the other one fails.
  const loops = Effect.all(
    [
      engine.transition(clips.turbine, { bus: "engine", fadeMs: 350 }),
      soundtrack.transition(clips.music, { bus: "music", fadeMs: 600 })
    ].map(start => start.pipe(provide, Effect.catch(Effect.logWarning))),
    { concurrency: "unbounded", discard: true }
  )

  return Platform.of({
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
    raceAudio: action => {
      switch (action) {
        case "start":
          return Effect.andThen(mix(true), loops)
        case "pause":
        case "resume":
          // Fade the buses so resuming never replays the intro or overrides master mute.
          return mix(action === "resume")
        case "stop":
          return Effect.andThen(engine.stop, soundtrack.stop)
      }
    },
    sound: (name, rate = 1) =>
      Audio.cue(clips[name], { rate, gain: cueGain[name] }).pipe(provide, Effect.provideService(Audio.Mixer, mixer))
  })
}))
