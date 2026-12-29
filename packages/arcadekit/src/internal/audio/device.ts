/** What sounds and a device say to each other. A device knows no node, and a sound knows no browser. */
import * as Data from "effect/Data"
import type * as Duration from "effect/Duration"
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

/** Turns down what is loud, so that loud and quiet sounds come closer together. The defaults are those of a browser. */
export interface Compressor {
  /** The level in decibels from which on it turns down, from -100 to 0. -24 by default. */
  readonly threshold?: number
  /** Over how many decibels above the threshold it sets in, from 0 to 40. 30 by default. */
  readonly knee?: number
  /** How many decibels more it takes for one more to be heard, from 1 to 20. 12 by default. */
  readonly ratio?: number
  /** How long it takes to turn down, up to a second. 3 milliseconds by default. */
  readonly attack?: Duration.Input
  /** How long it takes to turn up again, up to a second. 250 milliseconds by default. */
  readonly release?: Duration.Input
}
/** The echo of a place, taken from a recording of it. */
export interface Reverb {
  /**
   * It loads when the first node uses the bus, and until then there is no echo. `Audio.prepare` loads it before, or says
   * that it cannot.
   */
  readonly impulse: Clip
  /** The gain of the echo. 1 by default. */
  readonly wet?: number
  /** The gain of the sound itself. 0 by default, which suits a bus that others send to. */
  readonly dry?: number
}
/** What a bus feeds besides the master. */
export interface Send<Gain = number> { readonly to: Bus; readonly gain: Gain }

export interface BusSettings {
  /** Linear, and 1 leaves everything as it is. */
  readonly gain?: number
  /** How many voices it has at most, of those that the device has. */
  readonly maxVoices?: number
  /** Cutoff of a low-pass filter in hertz, at least 10. */
  readonly lowpass?: number
  readonly compressor?: Compressor
  readonly reverb?: Reverb
  /** Feed these as well, with what is left after the gain and the filter. They are declared above it, so there is no circle. */
  readonly sends?: readonly Send[]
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
  /** Each bus that a node or an input of `WebAudio.Device` has used so far, with the gain that it has right now. */
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number }>>
}

/** How a bus sounds at the moment. */
export interface Level {
  readonly gain: number
  /** Infinity without a filter. */
  readonly lowpass: number
  /** One that is not here is closed. */
  readonly sends: ReadonlyMap<Bus, number>
}
/** How a bus sounds while no node asks for anything else. */
export const restingOf = (bus: Bus | Master): Level => bus._tag === "Master" ? { gain: 1, lowpass: Infinity, sends: new Map() }
  : { gain: bus.gain ?? 1, lowpass: bus.lowpass ?? Infinity, sends: new Map(bus.sends?.map(({ to, gain }) => [to, gain])) }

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
    /** Where it was, or will be, at this time of the device. */
    readonly at: (time: number) => number
    readonly end: () => "ended" | AudioError | undefined
  }
}
/** What is loaded and can be played, more than once. */
export interface Track {
  /** Infinity for a stream until its browser knows. */
  readonly seconds: number
  readonly play: (start: Start) => Voice
}
/** When something is asked of a sound. */
export interface Moment {
  /** On the clock of the page, `performance.now()`, in seconds. */
  readonly time: number
  /** Seconds after the end of the last tick, for a device whose time is that of the ticks. */
  readonly since: number
}
export interface Driver {
  readonly state: () => State
  /** A tick of a page begins to say what is heard. */
  readonly beat: (tree: Tree) => void
  /** Seconds that the device has played, as of this tick. They stand still while it is locked or hidden. */
  readonly clock: () => number
  /** The next moment that a start or a new rate can have exactly. All of a tick get the same one, unless the tick takes too long. */
  readonly soon: () => number
  /** Which second of the {@link clock} the player hears at this moment. It stands still with the device. */
  readonly heard: (moment: Moment) => number
  /** How much later than that something on this bus is heard, in seconds. */
  readonly late: (bus: Bus | Master) => number
  /** Somebody will be heard on this bus, so load what it needs. */
  readonly ready: (bus: Bus | Master) => void
  /** How a bus sounds from now on. At first it is as it was declared. */
  readonly level: (bus: Bus | Master, level: Level, seconds: number) => void
  readonly load: (clip: Clip | Stream) => Effect.Effect<Track, Asset.LoadError | AudioError, Scope.Scope>
}
