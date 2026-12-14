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
export interface Settings {
  readonly maxVoices?: number
  /** Bound voices waiting on download and decode separately from playing voices. */
  readonly maxPending?: number
  readonly buses?: Readonly<Record<string, { readonly gain?: number; readonly maxVoices?: number }>>
}
export interface Options {
  readonly bus?: string
  readonly gain?: number
  readonly loop?: boolean
  readonly priority?: number
  readonly pan?: number
  readonly rate?: number
  readonly position?: Position
}
export interface Playback extends Required<Omit<Options, "position">> {
  readonly id: number
  readonly position?: Position
}
export interface Controls {
  readonly gain: (value: number, ms: number) => void
  readonly pan: (value: number) => void
  readonly spatial: (position: Position) => void
}
export interface Channel extends Controls {
  readonly start: (ended: () => void) => Effect.Effect<void, AudioError, Scope.Scope>
}

/** Drivers allocate scoped nodes. The mixer owns admission, routing and the asset leases. */
export interface Driver {
  readonly state: () => State
  readonly unlock: Effect.Effect<void, AudioError>
  readonly suspend: Effect.Effect<void, AudioError>
  readonly listener: (position: Position) => void
  readonly gain: (bus: string, gain: number, ms: number) => void
  readonly prepare: (data: Asset.Sound) => Effect.Effect<void, AudioError>
  readonly channel: (media: Media, options: Playback) => Effect.Effect<Channel, AudioError, Scope.Scope>
}

export interface Voice {
  readonly id: number
  readonly bus: string
  readonly awaitEnd: Effect.Effect<End>
  readonly stop: Effect.Effect<void>
  readonly fade: (gain: number, ms: number) => Effect.Effect<void>
  readonly pan: (value: number) => Effect.Effect<void>
  readonly spatial: (position: Position) => Effect.Effect<void>
}

export interface Stats {
  readonly state: State
  readonly pending: number
  readonly voices: number
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number; readonly muted: boolean }>>
}

export interface Service {
  readonly play: (ref: Clip, options?: Options) => Effect.Effect<Voice, Asset.LoadError | AudioError, Scope.Scope | Asset.Store>
  readonly stream: (url: string, options?: Options) => Effect.Effect<Voice, AudioError, Scope.Scope>
  readonly prepare: (ref: Clip) => Effect.Effect<void, Asset.LoadError | AudioError, Scope.Scope | Asset.Store>
  readonly stats: Effect.Effect<Stats>
  readonly unlock: Effect.Effect<void, AudioError>
  readonly suspend: Effect.Effect<void, AudioError>
  readonly listener: (position: Position) => Effect.Effect<void>
  readonly fade: (bus: string, gain: number, ms: number) => Effect.Effect<void>
  readonly mute: (bus: string, muted: boolean) => Effect.Effect<void>
  readonly duck: (bus: string, factor: number, ms: number) => Effect.Effect<void, never, Scope.Scope>
}
