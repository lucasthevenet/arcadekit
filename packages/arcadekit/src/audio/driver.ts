import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Asset } from "../assets/index.js"

export type Clip = Asset.Ref<Asset.Sound>
export type Media = Asset.Sound | { readonly kind: "stream"; readonly url: string }
export type State = "suspended" | "running" | "closed" | "interrupted"
export type End = "ended" | "stopped" | "stolen" | "released" | "closed"

export class AudioError extends Data.TaggedError("AudioError")<{
  readonly reason: "unavailable" | "suspended" | "closed" | "limit" | "decode" | "play" | "device"
  readonly cause?: unknown
}> {
  override get message() { return `Audio ${this.reason}` }
}

export interface Position {
  readonly x: number
  readonly y: number
  readonly z?: number
}
/** Evens out loud and quiet sounds. Defaults are those of a Web Audio `DynamicsCompressorNode`. */
export interface Compressor {
  /** Level in decibels above which the bus is turned down, from -100 to 0. */
  readonly threshold?: number
  /** Range in decibels above the threshold over which the ratio sets in, from 0 to 40. */
  readonly knee?: number
  /** Change of the input in decibels for 1 dB more output, from 1 to 20. */
  readonly ratio?: number
  /** Up to 1000. */
  readonly attackMs?: number
  /** Up to 1000. */
  readonly releaseMs?: number
}
/** The echo of a place, taken from a recording of it. Silent until `Audio.bus(name).prepare` has loaded that. */
export interface Reverb {
  readonly impulse: Clip
  /** Gain of the echo. */
  readonly wet?: number
  /** Gain of the sound itself. The default of 0 suits a bus that other buses send to. */
  readonly dry?: number
}
/** Effects of a bus that stay as they are. A sound passes the compressor, the reverb and then the gain of the bus. */
export interface Effects {
  readonly compressor?: Compressor
  readonly reverb?: Reverb
}
/** What a driver gets: checked, and with every default filled in. */
export interface ResolvedEffects {
  readonly compressor?: Required<Compressor>
  readonly reverb?: Required<Reverb>
}
export interface BusSettings extends Effects {
  readonly gain?: number
  readonly maxVoices?: number
  /** Cutoff of a low-pass filter in hertz. It comes after the gain and `Audio.bus(name).lowpass` moves it. */
  readonly lowpass?: number
  /** Gain at which this bus also feeds other buses, by name. It takes the sound after the gain and the filter. */
  readonly sends?: Readonly<Record<string, number>>
}
export interface Settings {
  readonly maxVoices?: number
  /** Bound voices waiting on download and decode separately from playing voices. */
  readonly maxPending?: number
  readonly buses?: Readonly<Record<string, BusSettings>>
}
export interface Options {
  readonly bus?: string
  readonly gain?: number
  readonly loop?: boolean
  readonly priority?: number
  readonly pan?: number
  readonly rate?: number
  /** Cutoff of a low-pass filter in hertz, at least 10. A voice has none until this or `voice.lowpass` asks for one. */
  readonly lowpass?: number
  readonly position?: Position
}
/** One sound of a group that starts together. */
export interface Part extends Options {
  readonly clip: Clip
}
export interface Playback extends Required<Omit<Options, "position" | "lowpass">> {
  readonly id: number
  readonly lowpass?: number
  readonly position?: Position
}
export interface Controls {
  readonly gain: (value: number, ms: number) => void
  readonly rate: (value: number, ms: number) => void
  readonly lowpass: (frequency: number, ms: number) => void
  readonly pan: (value: number) => void
  readonly spatial: (position: Position) => void
}
export interface Channel extends Controls {
  /** `at` is a time from `Driver.nextStart`. Without it the sound starts as soon as it can. Streams never get one. */
  readonly start: (ended: () => void, at?: number) => Effect.Effect<void, AudioError, Scope.Scope>
}

/** Drivers allocate scoped nodes. The mixer owns admission, routing and the asset leases. */
export interface Driver {
  readonly state: () => State
  /** The earliest time on the clock of the device, in seconds, that all channels started right now can still meet. */
  readonly nextStart: () => number
  readonly unlock: Effect.Effect<void, AudioError>
  readonly suspend: Effect.Effect<void, AudioError>
  readonly listener: (position: Position) => void
  readonly gain: (bus: string, gain: number, ms: number) => void
  /** Called at most once for a bus, before anything else reaches that bus. */
  readonly effects: (bus: string, effects: ResolvedEffects) => void
  /** Move the low-pass filter of a bus. A bus has none, and lets everything through, until the first call. */
  readonly lowpass: (bus: string, frequency: number, ms: number) => void
  /** Set the gain at which `bus` feeds `to`. The mixer never asks for a loop. */
  readonly send: (bus: string, to: string, gain: number, ms: number) => void
  /** Hand the reverb of a bus its impulse response. */
  readonly impulse: (bus: string, data: Asset.Sound) => Effect.Effect<void, AudioError>
  readonly prepare: (data: Asset.Sound) => Effect.Effect<void, AudioError>
  readonly channel: (media: Media, options: Playback) => Effect.Effect<Channel, AudioError, Scope.Scope>
}

export interface Voice {
  readonly id: number
  readonly bus: string
  readonly awaitEnd: Effect.Effect<End>
  readonly stop: Effect.Effect<void>
  readonly fade: (gain: number, ms: number) => Effect.Effect<void>
  /** Glide to another speed above 0, where 1 is the recorded one. The pitch follows. A stream changes at once and keeps its pitch. */
  readonly rate: (value: number, ms: number) => Effect.Effect<void>
  /** Glide the cutoff of a low-pass filter to a frequency in hertz, at least 10. 20000 lets everything through. */
  readonly lowpass: (hertz: number, ms: number) => Effect.Effect<void>
  readonly pan: (value: number) => Effect.Effect<void>
  readonly spatial: (position: Position) => Effect.Effect<void>
}

export type Voices<T extends readonly Part[]> = { readonly [K in keyof T]: Voice }

export interface Stats {
  readonly state: State
  readonly pending: number
  readonly voices: number
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number; readonly muted: boolean }>>
}

export interface Service {
  readonly play: (ref: Clip, options?: Options) => Effect.Effect<Voice, Asset.LoadError | AudioError, Scope.Scope | Asset.Store>
  readonly playTogether: <const T extends readonly Part[]>(
    parts: T
  ) => Effect.Effect<Voices<T>, Asset.LoadError | AudioError, Scope.Scope | Asset.Store>
  readonly stream: (url: string, options?: Options) => Effect.Effect<Voice, AudioError, Scope.Scope>
  readonly prepare: (ref: Clip) => Effect.Effect<void, Asset.LoadError | AudioError, Scope.Scope | Asset.Store>
  readonly stats: Effect.Effect<Stats>
  readonly unlock: Effect.Effect<void, AudioError>
  readonly suspend: Effect.Effect<void, AudioError>
  readonly listener: (position: Position) => Effect.Effect<void>
  readonly fade: (bus: string, gain: number, ms: number) => Effect.Effect<void>
  readonly mute: (bus: string, muted: boolean) => Effect.Effect<void>
  readonly lowpass: (bus: string, frequency: number, ms: number) => Effect.Effect<void>
  readonly send: (bus: string, to: string, gain: number, ms: number) => Effect.Effect<void>
  readonly prepareBus: (bus: string) => Effect.Effect<void, Asset.LoadError | AudioError, Asset.Store>
  readonly duck: (bus: string, factor: number, ms: number) => Effect.Effect<void, never, Scope.Scope>
}
