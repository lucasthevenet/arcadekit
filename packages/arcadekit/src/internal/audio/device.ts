/** What sounds and a device say to each other. A device knows no node, and a sound knows no browser. */
import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Asset } from "../../assets/index.js"
import type { Tree } from "../node/tree.js"

export class AudioError extends Data.TaggedError("AudioError")<{
  /** There is no device, or it cannot play what was loaded. */
  readonly reason: "unavailable" | "decode"
  readonly cause?: unknown
}> {
  override get message() { return `Audio ${this.reason}` }
}

/** A sound that is loaded and decoded before it plays, so it starts exactly when it should. */
export type Clip = Asset.Ref<Asset.Sound>
/** A sound that plays while it loads. `Audio.stream` makes one. */
export interface Stream { readonly kind: "stream"; readonly url: string }

export interface BusSettings {
  /** Linear, and 1 leaves everything as it is. */
  readonly gain?: number
  /** How many voices it has at most, of those that the device has. */
  readonly maxVoices?: number
}
/** `Audio.bus` declares one. */
export interface Bus extends BusSettings { readonly _tag: "Bus"; readonly name: string }
export interface Master { readonly _tag: "Master"; readonly name: "master" }
/** What everything goes through. */
export const master: Master = { _tag: "Master", name: "master" }

/**
 * - `"locked"`: the browser waits for the first gesture of the player.
 * - `"running"`: what plays is heard.
 * - `"hidden"`: the page is hidden, or the system has taken the device away, as a call does. Time stands still.
 */
export type State = "locked" | "running" | "hidden"
export interface Stats {
  readonly state: State
  /** How many sounds are heard right now. */
  readonly voices: number
  /** Each bus that a sound has used so far. */
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number }>>
}

/** How a voice sounds at the moment. */
export interface Look {
  /** What the way to the ears leaves of it: 1 is all, and at 0 it has no voice. */
  readonly near: number
  readonly pan: number
  readonly lowpass: number | undefined
}
/** All times are in seconds. */
export interface Start {
  readonly bus: Bus | Master
  readonly loop: boolean
  /** Where in the clip it starts. */
  readonly offset: number
  /** When, on the clock of the device. */
  readonly at: number
  readonly gain: number
  readonly rate: number
  readonly look: Look
  /** How long it takes to come in. */
  readonly fade: number
}
/** One sound as the device plays it. */
export interface Voice {
  readonly gain: (gain: number, seconds: number) => void
  readonly rate: (rate: number, at: number) => void
  readonly look: (look: Look) => void
  /** Go out, and let go of everything then. */
  readonly stop: (seconds: number) => void
  /** It has come to its end, or a sample of it is all that is left. */
  readonly done: () => void
  /** Only of a stream. When its data is late it stands still, so nobody else knows where it is. */
  readonly stream?: {
    readonly place: () => number
    readonly end: () => "ended" | AudioError | undefined
  }
}
/** What is loaded and can be played, more than once. */
export interface Track {
  /** Infinity for a stream until its browser knows. */
  readonly seconds: number
  readonly play: (start: Start) => Voice
}
export interface Driver {
  readonly state: () => State
  /** A tick of a page begins to say what is heard. */
  readonly beat: (tree: Tree) => void
  /** Seconds that the device has played, as of this tick. They stand still while it is locked or hidden. */
  readonly clock: () => number
  /** The next moment that a start or a new rate can have exactly. All of a tick get the same one, unless the tick takes too long. */
  readonly soon: () => number
  readonly load: (clip: Clip | Stream) => Effect.Effect<Track, Asset.LoadError | AudioError, Scope.Scope>
}
