import * as Clock from "effect/Clock"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import {
  AudioError, type Driver, type Playback, type Position, type ResolvedEffects, type Settings, type State
} from "./driver.js"
import { make } from "./mixer.js"

export type Trace =
  /** Sounds that started together carry the same `at`, in seconds on the Effect clock. */
  | { readonly _tag: "Play"; readonly url: string; readonly options: Playback; readonly at?: number }
  | { readonly _tag: "Release"; readonly id: number }
  | { readonly _tag: "Bus"; readonly bus: string; readonly gain: number; readonly ms: number }
  | { readonly _tag: "Fade"; readonly id: number; readonly gain: number; readonly ms: number }
  | { readonly _tag: "Rate"; readonly id: number; readonly rate: number; readonly ms: number }
  | { readonly _tag: "Filter"; readonly id: number; readonly frequency: number; readonly ms: number }
  | { readonly _tag: "Pan"; readonly id: number; readonly pan: number }
  | { readonly _tag: "Position"; readonly id: number; readonly position: Position }
  | { readonly _tag: "Listener"; readonly position: Position }
  | { readonly _tag: "Effects"; readonly bus: string; readonly effects: ResolvedEffects }
  | { readonly _tag: "Lowpass"; readonly bus: string; readonly frequency: number; readonly ms: number }
  | { readonly _tag: "Send"; readonly bus: string; readonly to: string; readonly gain: number; readonly ms: number }
  /** The reverb of this bus has its impulse response. */
  | { readonly _tag: "Impulse"; readonly bus: string; readonly url: string }

export interface SilentSettings extends Settings {
  readonly suspended?: boolean
  /** Simulated duration of one-shots, driven by the Effect clock. */
  readonly durationMs?: number
  readonly trace?: (event: Trace) => void
}

export function makeSilent(settings: SilentSettings = {}) {
  const { trace, durationMs = 0 } = settings
  if (!Number.isFinite(durationMs) || durationMs < 0) throw new RangeError("Invalid silent duration")
  return Effect.gen(function*() {
    const clock = yield* Clock.Clock
    let state: State = settings.suspended ? "suspended" : "running"
    const change = (next: State) => Effect.suspend(() => {
      if (state === "closed") return Effect.fail(new AudioError({ reason: "closed" }))
      state = next
      return Effect.void
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => { state = "closed" }))
    const driver: Driver = {
      state: () => state, nextStart: () => clock.currentTimeMillisUnsafe() / 1000, unlock: change("running"), suspend: change("suspended"),
      listener: position => trace?.({ _tag: "Listener", position }),
      gain: (bus, gain, ms) => trace?.({ _tag: "Bus", bus, gain, ms }),
      effects: (bus, effects) => trace?.({ _tag: "Effects", bus, effects }),
      lowpass: (bus, frequency, ms) => trace?.({ _tag: "Lowpass", bus, frequency, ms }),
      send: (bus, to, gain, ms) => trace?.({ _tag: "Send", bus, to, gain, ms }),
      impulse: (bus, { url }) => Effect.sync(() => trace?.({ _tag: "Impulse", bus, url })),
      prepare: () => Effect.void,
      channel: (media, options) => {
        const { id } = options
        let { rate } = options
        let changed = Deferred.makeUnsafe<void>()
        /** Plays to the end of a one-shot. A new rate counts at once here, also when a device would glide there. */
        const last = Effect.gen(function*() {
          let left = durationMs
          while (true) {
            const since = yield* Clock.currentTimeMillis
            const pace = rate
            const over = yield* Effect.raceFirst(
              Effect.as(Effect.sleep(left / pace), true), Effect.as(Deferred.await(changed), false)
            )
            if (over) return
            left = Math.max(0, left - ((yield* Clock.currentTimeMillis) - since) * pace)
          }
        })
        return Effect.succeed({
          gain: (gain, ms) => trace?.({ _tag: "Fade", id, gain, ms }),
          rate: (value, ms) => {
            trace?.({ _tag: "Rate", id, rate: value, ms })
            rate = value
            const waiting = changed
            changed = Deferred.makeUnsafe()
            Deferred.doneUnsafe(waiting, Effect.void)
          },
          lowpass: (frequency, ms) => trace?.({ _tag: "Filter", id, frequency, ms }),
          pan: pan => trace?.({ _tag: "Pan", id, pan }),
          spatial: position => trace?.({ _tag: "Position", id, position }),
          start: (ended, at) => Effect.gen(function*() {
            trace?.({ _tag: "Play", url: media.url, options, ...(at !== undefined && { at }) })
            yield* Effect.addFinalizer(() => Effect.sync(() => trace?.({ _tag: "Release", id })))
            if (!options.loop) {
              yield* Effect.forkScoped(Effect.andThen(last, Effect.sync(ended)))
            }
          })
        })
      }
    }
    return yield* make(driver, settings)
  })
}
