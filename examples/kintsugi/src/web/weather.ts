import { Effect, Semaphore } from "effect"
import { Audio } from "arcadekit/audio"
import { complain, type Tracks } from "./clips.ts"
import { beds, type Place } from "./score.ts"

const still = { wind: 0, night: 0, rain: 0 }

/** Wind, insects and rain. Each keeps one voice once it was heard, and from then on only its gain moves. */
export const makeWeather = ({ files, load, lost }: Tracks) =>
  Effect.gen(function* () {
    const mixer = yield* Audio.Mixer
    const lock = yield* Semaphore.make(1)
    const voices: Partial<Record<keyof typeof still, Audio.Voice>> = {}
    let place: Place | null = "dusk"
    let settled = false

    const settle = (fadeMs: number) =>
      lock.withPermit(
        Effect.gen(function* () {
          if ((yield* mixer.stats).state !== "running") return
          const mix = place ? beds[place] : still
          for (const name of ["wind", "night", "rain"] as const) {
            if (!voices[name]) {
              if (mix[name] > 0) yield* load(name)
              if (mix[name] === 0 || lost.has(name)) continue
              const quiet = { bus: "ambience", loop: true, gain: 0, priority: 8 }
              const voice = yield* Effect.catch(Audio.play(files[name], quiet), error =>
                Effect.as(complain(error), undefined)
              )
              if (!voice) continue
              voices[name] = voice
            }
            yield* voices[name]!.fade(mix[name], fadeMs)
          }
          settled = true
        })
      )

    return {
      settle,
      /** `retry` starts what could not start before. */
      turn: (next: Place | null, retry = true) =>
        Effect.suspend(() => {
          if (next === place && (settled || !retry)) return Effect.void
          place = next
          return settle(2400)
        })
    }
  })
