/** A device that makes no sound. Its time is that of the ticks of the page, so a test hears the same every time. */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Desk, Mixer } from "./desk.js"
import type { Driver, Look, Start, State, Voice } from "./device.js"

/** What a silent device was told. `at` is its time in seconds, and `id` is one voice. */
export type Trace =
  | {
    readonly _tag: "Start"; readonly id: number; readonly url: string; readonly at: number; readonly bus: string; readonly loop: boolean
    /** Where in the clip it starts, in seconds. */
    readonly offset: number
    readonly gain: number; readonly rate: number; readonly look: Look
  }
  | { readonly _tag: "Gain" | "Rate"; readonly id: number; readonly to: number }
  | { readonly _tag: "Look"; readonly id: number; readonly look: Look }
  /** How a bus sounds from now on, once a node asks for something else than what it was declared with. */
  | {
    readonly _tag: "Bus"; readonly bus: string; readonly gain: number; readonly lowpass: number | undefined
    readonly sends: Readonly<Record<string, number>>
    /** How long it takes to get there, in seconds. */
    readonly fade: number
  }
  /** `End` is one that came to its end, and `Stop` is any other. */
  | { readonly _tag: "Stop" | "End"; readonly id: number; readonly url: string; readonly at: number }

export interface SilentSettings {
  /** 32 by default. */
  readonly maxVoices?: number
  /** How long each clip and each stream is. One second by default. */
  readonly length?: Duration.Input
  /** How much later something is heard than it is played, as with the speaker of a player. 0 by default. */
  readonly latency?: Duration.Input
  /** Asked on each tick, so a test can lock the device or hide the page, and open it again. */
  readonly state?: () => State
  readonly trace?: (event: Trace) => void
}

/**
 * A device that makes no sound, for a test and for a page without a screen. It says what is heard, and when.
 *
 * @category Devices
 * @since 1.0.0-alpha.3
 */
export const silent = ({ maxVoices, length = "1 second", latency = 0, state = () => "running", trace }: SilentSettings = {}): Layer.Layer<Mixer> =>
  Layer.sync(Mixer)(() => {
    const seconds = Duration.toSeconds(Duration.fromInputUnsafe(length))
    const late = Duration.toSeconds(Duration.fromInputUnsafe(latency))
    let time = 0, last = 0, next = 0
    const play = (url: string) => ({ bus, loop, offset, at, gain, rate, look }: Start): Voice => {
      const id = next++
      trace?.({ _tag: "Start", id, url, at, bus: bus.name, loop, offset, gain, rate, look })
      return {
        gain: to => trace?.({ _tag: "Gain", id, to }),
        rate: to => trace?.({ _tag: "Rate", id, to }),
        look: look => trace?.({ _tag: "Look", id, look }),
        stop: () => trace?.({ _tag: "Stop", id, url, at: time }),
        done: () => trace?.({ _tag: "End", id, url, at: time })
      }
    }
    const driver: Driver = {
      state, clock: () => time, soon: () => time,
      beat: ({ tick, dt }) => {
        // Two pages can share it. The one that is ahead moves the time.
        const now = tick * dt
        if (state() === "running") time += Math.max(0, now - last)
        last = Math.max(last, now)
      },
      heard: ({ since }) => Math.max(0, time + (state() === "running" ? since : Math.min(0, since)) - late),
      late: () => 0,
      ready: () => {},
      level: ({ name: bus }, { gain, lowpass, sends }, fade) => trace?.({
        _tag: "Bus", bus, gain, lowpass: lowpass === Infinity ? undefined : lowpass, fade,
        sends: Object.fromEntries([...sends].map(([{ name }, gain]) => [name, gain]))
      }),
      load: clip => Effect.succeed({ seconds, play: play("kind" in clip ? clip.url : clip.source.url) })
    }
    return new Desk(driver, maxVoices)
  })
