/** What nodes and a device say to each other. A device knows no node, and a node knows no browser. */
import { Data, type Duration, type Effect, type Scope } from "effect"
import type { Asset } from "arcadekit/assets"
import type { Live, Space, Tree } from "../../../../packages/arcadekit/dist/internal/node/tree.js"

export class AudioError extends Data.TaggedError("AudioError")<{
  readonly reason: "unavailable" | "decode"
  readonly cause?: unknown
}> {}

/** A sound that is decoded before it plays, so it starts exactly when it should. */
export type Clip = Asset.Ref<Asset.Sound>
export interface Stream { readonly kind: "stream"; readonly url: string }

/** Made by `Audio.point2D` and `Audio.point3D`. */
export interface Point {
  readonly space: Space<any>
  readonly near: number
  readonly far?: number
  readonly at?: object
}

/** A bus as it is while no node changes it. A sound passes compressor, reverb, gain and filter, and then goes to the master and the sends. */
export interface BusSettings {
  readonly gain?: number
  /** Cutoff of a low-pass filter in hertz. */
  readonly lowpass?: number
  readonly sends?: readonly Send[]
  /** How many voices it has at most, of those that the device has. */
  readonly maxVoices?: number
  /** Evens out loud and quiet sounds. `{}` has the defaults of the Web Audio compressor. */
  readonly compressor?: {
    readonly threshold?: number
    readonly knee?: number
    readonly ratio?: number
    readonly attack?: Duration.Input
    readonly release?: Duration.Input
  }
  /** The echo of a place, from a recording of it. The device loads it, and sounds play without the echo until then. */
  readonly reverb?: { readonly impulse: Clip; readonly wet?: number; readonly dry?: number }
}
export interface Bus extends BusSettings { readonly _tag: "Bus"; readonly name: string }
export interface Master { readonly _tag: "Master"; readonly name: "master" }
export interface Send<G = number> { readonly to: Bus; readonly gain: G }

export interface Stats {
  /** `"locked"` until the player's first gesture. */
  readonly state: State
  readonly voices: number
  /** Gain and voices of each bus in use. */
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number }>>
}
export type State = "locked" | "running" | "hidden"

/** What is loaded. A stream has no length until its browser says so. */
export interface Track {
  readonly url: string
  readonly seconds: number
  readonly source?: AudioBuffer
}
/** What changes from tick to tick, with nothing left to work out. */
export interface Look {
  /** What the distance leaves of it. */
  readonly near: number
  readonly pan: number
  readonly lowpass: number | undefined
}
export interface Start {
  readonly track: Track
  readonly bus: Bus | Master
  readonly loop: boolean
  /** Where in the clip it starts, in seconds. */
  readonly offset: number
  /** When, on the clock of the device. */
  readonly at: number
  readonly gain: number
  readonly rate: number
  readonly look: Look
  /** Seconds to come in. */
  readonly fade: number
}
/** One sound as the device plays it. */
export interface Voice {
  readonly look: (look: Look) => void
  readonly gain: (gain: number, seconds: number) => void
  readonly rate: (rate: number, at: number) => void
  readonly stop: (seconds: number) => void
}
export interface BusLevel {
  readonly gain: number
  readonly lowpass: number | undefined
  readonly sends: ReadonlyMap<Bus, number>
}
export interface Driver {
  readonly state: () => State
  /** Seconds that the device has played. It stands still while the device is locked or hidden. */
  readonly clock: (tree: Tree) => number
  /** Seconds that go on whatever the device does. */
  readonly wall: (tree: Tree) => number
  /** The next moment that a start or a new rate can have exactly. */
  readonly soon: (tree: Tree) => number
  readonly load: (clip: Clip | Stream) => Effect.Effect<Track, Asset.LoadError | AudioError, Scope.Scope>
  /** `ended` is told when it has come to its end by itself. */
  readonly start: (start: Start, ended: () => void) => Voice
  readonly level: (bus: Bus | Master, level: BusLevel, seconds: number) => void
  /** Something to do as soon as the device runs, without waiting for a tick. */
  readonly onRunning: (run: () => void) => void
}
export type { Live, Space, Tree }
