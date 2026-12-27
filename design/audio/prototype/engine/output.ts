/** What makes the sound: a Web Audio context, or nothing but a list of what would have played. */
import type { Asset } from "arcadekit/assets"

export type Clip = Asset.Ref<Asset.Sound>

export interface Bus {
  readonly name: string
  readonly settings: BusSettings
}
export interface BusSettings {
  readonly gain?: number
  readonly maxVoices?: number
  readonly lowpass?: number
  readonly compressor?: {
    readonly threshold?: number
    readonly knee?: number
    readonly ratio?: number
    readonly attackMs?: number
    readonly releaseMs?: number
  }
  readonly reverb?: { readonly impulse: Clip; readonly wet?: number; readonly dry?: number }
  readonly sends?: readonly Send[]
}
export interface Send {
  readonly to: Bus
  readonly gain: number
}

/** What a voice does at this moment. */
export interface Levels {
  readonly gain: number
  /** What the distance leaves of it. */
  readonly near: number
  readonly rate: number
  readonly lowpass: number
  readonly pan: number
  /** Gain of each part that starts together. */
  readonly parts: readonly number[]
}
export interface Mixed {
  readonly gain: number
  readonly lowpass: number
  readonly sends: ReadonlyMap<Bus, number>
}

export interface Started {
  readonly name: string
  readonly parts: readonly (Clip | string)[]
  readonly loop: boolean
  readonly bus: Bus
  readonly fade: number
  /** How many seconds a change of its levels takes, but for what follows from its place. */
  readonly glide: number
  readonly levels: Levels
  readonly ended: () => void
}
export interface Voice {
  readonly move: (levels: Levels) => void
  readonly pause: (paused: boolean) => void
  /** Fade out and let go of everything. */
  readonly stop: (fade: number) => void
}

export interface Output {
  /** Whether what starts now is heard now. */
  readonly running: () => boolean
  readonly changed: (listener: () => void) => void
  /** A moment that everything started right now can still meet. */
  readonly soon: () => number
  readonly decode: (sound: Asset.Sound, clip: Clip) => Promise<void>
  /** Whether a clip has to be loaded at all. */
  readonly loads: boolean
  readonly ready: (clip: Clip | string) => boolean
  readonly start: (sound: Started, at?: number) => Voice
  readonly mix: (bus: Bus, mixed: Mixed, fade: number) => void
}

export type Trace =
  | { readonly _tag: "Start"; readonly name: string; readonly clips: readonly string[]; readonly loop: boolean; readonly bus: string; readonly levels: Levels; readonly at?: number }
  | { readonly _tag: "Levels"; readonly name: string; readonly levels: Levels }
  | { readonly _tag: "Pause"; readonly name: string; readonly paused: boolean }
  | { readonly _tag: "Stop"; readonly name: string; readonly fade: number }
  | { readonly _tag: "Mix"; readonly bus: string; readonly gain: number; readonly lowpass: number; readonly fade: number }

export const nameOf = (clip: Clip | string) => typeof clip === "string" ? clip : clip.source.url

/** No device. It needs no files, and one-shots end after `seconds` of the clock that `clock` advances. */
export function silent(settings: { readonly locked?: boolean; readonly seconds?: number; readonly trace?: (event: Trace) => void } = {}) {
  let running = !settings.locked, now = 0
  const listeners: (() => void)[] = [], ends = new Set<{ left: number; paused: boolean; readonly end: () => void }>()
  const trace = settings.trace ?? (() => {})
  const output: Output = {
    running: () => running,
    changed: listener => void listeners.push(listener),
    soon: () => now, loads: false, ready: () => true, decode: async () => {},
    start({ name, parts, loop, bus, levels, ended }, at) {
      const one = { left: loop ? Infinity : settings.seconds ?? 0, paused: false, end: ended }
      ends.add(one)
      let last = levels
      trace({ _tag: "Start", name, clips: parts.map(nameOf), loop, bus: bus.name, levels, ...(at !== undefined && { at }) })
      return {
        move(levels) {
          if (JSON.stringify(levels) !== JSON.stringify(last)) trace({ _tag: "Levels", name, levels })
          last = levels
        },
        pause(paused) {
          if (one.paused === paused) return
          one.paused = paused
          trace({ _tag: "Pause", name, paused })
        },
        stop(fade) {
          if (ends.delete(one)) trace({ _tag: "Stop", name, fade })
        }
      }
    },
    mix: (bus, { gain, lowpass }, fade) => trace({ _tag: "Mix", bus: bus.name, gain, lowpass, fade })
  }
  return {
    output,
    unlock() {
      running = true
      for (const listener of listeners) listener()
    },
    clock(seconds: number) {
      now += seconds
      for (const one of [...ends]) {
        if (one.paused || (one.left -= seconds) > 0) continue
        ends.delete(one)
        one.end()
      }
    }
  }
}
