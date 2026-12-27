/**
 * What both shapes stand on: which sounds are on, which play once, and what is mixed. It knows nothing of nodes.
 *
 * What is on waits for the device, and starts from its beginning when the device runs. What plays once is missed when
 * the device cannot play it right now.
 */
import { Context, Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import type { Scope } from "effect"
import { type Bus, type Clip, type Output, silent, type Voice } from "./output.ts"
import { levelsOf, master, web } from "./web.ts"

export type End = "ended" | "stopped" | "missed"

export interface Mix {
  readonly gain?: number
  readonly duck?: number
  readonly lowpass?: number
  readonly mute?: boolean
  readonly sends?: ReadonlyMap<Bus, number>
}

/** A sound that is on, for as long as somebody says so. */
export interface On {
  readonly clips: readonly (Clip | string)[]
  /** Two sounds with the same key are the same one. */
  readonly key: string
  readonly loop: boolean
}

export class Held {
  wish: On | undefined
  private voice: { readonly key: string; readonly plays: Voice } | undefined
  /** The sound that came to its end by itself, and is not started again before it was off. */
  private over: string | undefined
  paused = false
  levels = levelsOf({})
  constructor(
    private readonly output: Output, readonly name: string, readonly bus: Bus, readonly fade: number,
    readonly glide: number
  ) {}
  /** Tells the node that has it now. */
  ended: (end: End) => void = () => {}
  get sounds() { return this.voice !== undefined }
  /** Bring what plays in line with the wish. It answers whether something should start now. */
  settle(): boolean {
    const { wish, voice } = this
    if (voice && voice.key !== wish?.key) {
      voice.plays.stop(this.fade)
      this.voice = undefined
      this.ended("stopped")
    }
    if (!wish) this.over = undefined
    this.voice?.plays.pause(this.paused)
    this.voice?.plays.move(this.levels)
    return wish !== undefined && !this.voice && !this.paused && this.over !== wish.key
      && this.output.running() && wish.clips.every(this.output.ready)
  }
  start(at: number) {
    const { clips, key, loop } = this.wish!
    this.voice = {
      key,
      plays: this.output.start({
        name: this.name, parts: clips, loop, bus: this.bus, fade: this.fade, glide: this.glide, levels: this.levels,
        ended: () => {
          this.voice = undefined
          this.over = key
          this.ended("ended")
        }
      }, at)
    }
  }
  free() {
    this.wish = undefined
    this.settle()
  }
}

export interface Service {
  readonly output: Output
  readonly load: (clip: Clip) => Effect.Effect<void, Asset.LoadError, Scope.Scope>
  readonly hold: (held: Held) => () => void
  /** Look again at everything that is on, together with whatever else asks in this turn. */
  readonly settle: () => void
  readonly mix: (bus: Bus, id: object, mix: Mix | undefined, fade: number) => void
}
export class Mixer extends Context.Service<Mixer, Service>()("prototype/Audio/Mixer") {}

function make(output: Output, store: typeof Asset.Store.Service | undefined): Service {
  const all = new Set<Held>(), mixes = new Map<Bus, Map<object, Mix>>(), shown = new Map<Bus, string>()
  let asked = false
  const flush = () => {
    asked = false
    const starting = [...all].filter(held => held.settle())
    if (starting.length === 0) return
    const at = output.soon()
    for (const held of starting) held.start(at)
  }
  const settle = () => {
    if (asked) return
    asked = true
    queueMicrotask(flush)
  }
  output.changed(settle)
  return {
    output, settle,
    load: clip => store
      ? Effect.flatMap(store.acquire(clip), sound => Effect.promise(() => output.decode(sound, clip))).pipe(Effect.map(settle))
      : Effect.void,
    hold(held) {
      all.add(held)
      return () => {
        held.free()
        all.delete(held)
      }
    },
    mix(bus, id, mix, fade) {
      const those = mixes.get(bus) ?? new Map<object, Mix>()
      mixes.set(bus, those)
      if (mix) those.set(id, mix)
      else those.delete(id)
      const now = [...those.values()], { gain = 1, lowpass = 24_000, sends = [] } = bus.settings, sent = new Map<Bus, number>()
      for (const [to, gain] of [...sends.map(({ to, gain }) => [to, gain] as const), ...now.flatMap(({ sends = [] }) => [...sends])]) {
        sent.set(to, Math.max(gain, sent.get(to) ?? 0))
      }
      const mixed = {
        gain: now.some(({ mute }) => mute) ? 0
          : now.reduce((product, { gain = 1 }) => product * gain, gain) * Math.min(1, ...now.map(({ duck = 1 }) => duck)),
        lowpass: Math.min(lowpass, ...now.map(({ lowpass = 24_000 }) => lowpass)),
        sends: sent
      }
      const key = JSON.stringify([mixed.gain, mixed.lowpass, [...mixed.sends].map(([to, gain]) => [to.name, gain])])
      if (shown.get(bus) === key) return
      shown.set(bus, key)
      output.mix(bus, mixed, fade)
    }
  }
}

export const webLayer = ({ context, gestures = globalThis.document }: { readonly context?: AudioContext; readonly gestures?: EventTarget } = {}) =>
  Layer.effect(Mixer, Effect.gen(function*() {
    const store = yield* Asset.Store, ctx = context ?? new AudioContext()
    const wake = () => { if (ctx.state !== "running") void ctx.resume() }
    yield* Effect.acquireRelease(
      Effect.sync(() => { for (const name of ["pointerdown", "keydown", "click"]) gestures.addEventListener(name, wake, { capture: true }) }),
      () => Effect.sync(() => { for (const name of ["pointerdown", "keydown", "click"]) gestures.removeEventListener(name, wake, { capture: true }) })
    )
    return make(web(ctx), store)
  }))

/** The headless device, with what a test does to it. */
export function silentDevice(settings?: Parameters<typeof silent>[0]) {
  const { output, unlock, clock } = silent(settings)
  return { layer: Layer.succeed(Mixer, make(output, undefined)), unlock, clock }
}

export { levelsOf, master }
