/** A device that makes no sound. Its time is that of the ticks of the page, so a test hears the same every time. */
import { Duration, Effect, Layer } from "effect"
import { Desk } from "./desk.ts"
import type { BusLevel, Driver, Look, State, Tree } from "./device.ts"
import { Mixer } from "./nodes.ts"

/** What it was told. `at` is the time of the device in seconds, and `id` is one sound. */
export type Trace =
  | { readonly _tag: "Start"; readonly id: number; readonly url: string; readonly at: number; readonly offset: number; readonly bus: string; readonly gain: number; readonly rate: number; readonly look: Look }
  | { readonly _tag: "Look"; readonly id: number; readonly look: Look }
  | { readonly _tag: "Gain" | "Rate"; readonly id: number; readonly to: number }
  /** Somebody stopped it. */
  | { readonly _tag: "Stop"; readonly id: number; readonly url: string; readonly at: number }
  /** It came to its end. */
  | { readonly _tag: "End"; readonly id: number; readonly url: string; readonly at: number }
  | { readonly _tag: "Bus"; readonly bus: string; readonly gain: number; readonly lowpass: number | undefined; readonly sends: Readonly<Record<string, number>> }

export interface SilentSettings {
  readonly maxVoices?: number
  /** How long every clip is. One second by default. */
  readonly length?: Duration.Input
  /** Asked on each tick, so a test can lock the device, or hide the page, and open it again. */
  readonly state?: () => State
  readonly trace?: (event: Trace) => void
}
export const silent = ({ maxVoices = 32, length = "1 second", state = () => "running", trace = () => {} }: SilentSettings = {}): Layer.Layer<Mixer> =>
  Layer.sync(Mixer)(() => {
    const seconds = Duration.toSeconds(Duration.fromInputUnsafe(length)), ends = new Map<number, { readonly at: number; readonly end: () => void }>()
    let time = 0, tick = 0, next = 0, ready: (() => void)[] = []
    const clock = (tree: Tree) => {
      if (tree.tick !== tick) {
        if (state() === "running") time += (tree.tick - tick) * tree.dt
        tick = tree.tick
        for (const [id, { at, end }] of ends) if (time >= at) { ends.delete(id); end() }
        if (state() === "running") for (const run of ready) run()
      }
      return time
    }
    const driver: Driver = {
      state, clock, soon: clock, wall: tree => { clock(tree); return tree.tick * tree.dt },
      load: clip => Effect.succeed({ url: "kind" in clip ? clip.url : clip.source.url, seconds }),
      start({ track: { url }, bus, loop, offset, at, gain, rate, look }, ended) {
        const id = next++
        trace({ _tag: "Start", id, url, at, offset, bus: bus.name, gain, rate, look })
        if (!loop) ends.set(id, { at: at + (seconds - offset) / rate, end: () => { trace({ _tag: "End", id, url, at: time }); ended() } })
        return {
          look: look => trace({ _tag: "Look", id, look }),
          gain: to => trace({ _tag: "Gain", id, to }),
          rate: to => trace({ _tag: "Rate", id, to }),
          stop: () => { if (loop || ends.delete(id)) trace({ _tag: "Stop", id, url, at: time }) }
        }
      },
      level: ({ name }, { gain, lowpass, sends }: BusLevel) =>
        trace({ _tag: "Bus", bus: name, gain, lowpass, sends: Object.fromEntries([...sends].map(([to, gain]) => [to.name, gain])) }),
      onRunning: run => { ready = [...ready, run] }
    }
    return { desk: new Desk(driver, maxVoices) }
  })
