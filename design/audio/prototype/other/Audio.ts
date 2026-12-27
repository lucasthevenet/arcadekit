/**
 * Sounds as nodes of a page. A player node plays a stream, is heard where its node is, and falls silent with it.
 *
 * | Godot | Here |
 * | --- | --- |
 * | `AudioStreamPlayer`, `-2D`, `-3D` | {@link Player}, {@link Player2D}, {@link Player3D} |
 * | `AudioStream` and its `loop` | {@link Stream}: a clip, {@link loop}, {@link media}, {@link random}, {@link layers} |
 * | `AudioStreamPolyphonic`, `max_polyphony` | `polyphony` of a player, and what `play` takes |
 * | `AudioListener2D`, `-3D` | {@link Listener2D}, {@link Listener3D}. Without one, the camera hears |
 * | the bus layout | {@link bus}, a value |
 * | `AudioServer.set_bus_*` | {@link Mix}, a node |
 *
 * Nothing in here can be part of a game. What is asked of a game node is asked so that a rollback never makes a sound:
 *
 * - `play` and `stop` in a handler of a signal of a game node count when that signal is confirmed, and are forgotten when
 *   it is taken back. `kart.crashed` and `kart.crashed.confirmed` sound the same.
 * - A player below a node that follows a game node begins once that game node is in the confirmed tick.
 * - `gain` and `paused` are asked with `Node.confirmed`. What only shapes a sound that is there already, which is `rate`,
 *   `lowpass`, `pan` and the place, is what the player sees.
 * - `play` in a `Node.process` or `Node.frame` that has asked a game node something without `Node.confirmed` dies, and
 *   says so.
 */
import type * as Duration from "effect/Duration"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Node } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Renderer } from "arcadekit/browser"

type Bound<A> = Renderer.Bound<A>
const todo = (): never => { throw new Error("a sketch") }

// ---------------------------------------------------------------------------------------------------------------------
// Streams: what a player plays. They are values without state, so any number of players can share one.
// ---------------------------------------------------------------------------------------------------------------------

/** A sound that is loaded whole, from `Asset.sound`. It is a stream as it stands, and plays once. */
export type Clip = Asset.Ref<Asset.Sound>

/** A long file that plays while it loads. */
export interface Media { readonly _tag: "Media"; readonly url: string }
/** One of several clips, another one each time. */
export interface Random extends Spread { readonly _tag: "Random"; readonly clips: readonly Clip[] }
/** Clips that play as one. */
export interface Layers { readonly _tag: "Layers"; readonly parts: readonly Part[] }
/** A stream that starts over at its end. */
export interface Loop { readonly _tag: "Loop"; readonly of: Clip | Media | Layers }
export type Stream = Clip | Media | Random | Layers | Loop

/** Between which two values each play picks one. */
export interface Spread {
  readonly rate?: readonly [least: number, most: number]
  readonly gain?: readonly [least: number, most: number]
}
/** One layer. Bind its gain to let it come and go. The player that plays the layers asks for it. */
export interface Part { readonly clip: Clip; readonly gain?: Bound<number> }

/** Play this again and again, without a gap for clips. */
export const loop = (of: Loop["of"]): Loop => ({ _tag: "Loop", of })

/** Play a long file from this address while it loads. Another origin has to allow the request. `rate` keeps its pitch. */
export const media = (url: string): Media => ({ _tag: "Media", url })

/** Play one of these each time, and never the same twice in a row. The choice is that of the page, not of the match. */
export const random = (clips: readonly [Clip, ...Clip[]], spread: Spread = {}): Random =>
  ({ _tag: "Random", clips, ...spread })

/**
 * Play these clips on the same sample, such as the layers of music. They begin when all are loaded, and one that cannot be
 * loaded stays silent. Clips of one length stay in step for good when they {@link loop}. Media has no exact start, so it
 * cannot be a layer.
 */
export const layers = (parts: readonly [Part, ...Part[]]): Layers => ({ _tag: "Layers", parts })

// ---------------------------------------------------------------------------------------------------------------------
// Buses
// ---------------------------------------------------------------------------------------------------------------------

/** Where sounds are mixed before they go to {@link master}. */
export interface Bus extends BusSettings { readonly _tag: "Bus"; readonly name: string }
/** What everything that sounds goes through. */
export interface Master { readonly _tag: "Master" }
/** How much of a bus also goes to another one. */
export interface Send<G = number> { readonly to: Bus; readonly gain: G }

export interface BusSettings {
  readonly gain?: number
  /** Cutoff of a low-pass filter in hertz. */
  readonly lowpass?: number
  /** How many voices it has at most, of those that the device has. */
  readonly maxVoices?: number
  /** Evens out loud and quiet sounds. It delays the bus by 6 ms, so keep what is in step on one bus. */
  readonly compressor?: Compressor
  /** The echo of a place. It loads by itself, and sounds pass without it until then. */
  readonly reverb?: Reverb
  /** A bus is a constant that can only name those above it, so these cannot go in a circle. */
  readonly sends?: readonly Send[]
}
/** Defaults are those of a Web Audio `DynamicsCompressorNode`. */
export interface Compressor {
  /** In decibels, as `knee` is. */
  readonly threshold?: number
  readonly knee?: number
  readonly ratio?: number
  readonly attack?: Duration.Input
  readonly release?: Duration.Input
}
export interface Reverb {
  /** A recording of one short bang in that place. */
  readonly impulse: Clip
  /** Gain of the echo, 1 by default. */
  readonly wet?: number
  /** Gain of the sound itself. It is 0 by default, for a bus that others send to. */
  readonly dry?: number
}

/**
 * Declare a bus, as a constant next to the sounds that use it. It exists on a device once something uses it. A sound passes
 * compressor, reverb, gain and filter in this order, and then goes to the master and the `sends`.
 */
export const bus = (name: string, settings: BusSettings = {}): Bus => ({ ...settings, _tag: "Bus", name })
export const master: Master = { _tag: "Master" }

export interface MixProps {
  readonly bus: Bus | Master
  /** Multiplies with the gain of the bus and of every other `Mix` of it. */
  readonly gain?: Bound<number>
  /** Cutoff in hertz. The lowest one that is asked of a bus holds. */
  readonly lowpass?: Bound<number>
  /** The strongest send to a bus holds. One that would close a circle of buses throws a `RangeError`. */
  readonly sends?: readonly Send<Bound<number>>[]
  /** How long it takes to set in when the node comes, and to let go when it leaves. */
  readonly fade?: Duration.Input
}
/**
 * Changes a bus for as long as this node is there: a volume of the settings, a mute, a duck while somebody speaks, or a
 * filter while a menu is open. Nothing has to be put back.
 */
export class Mix extends Node.Service<Mix>()("Mix", {
  make: (_: MixProps): Effect.Effect<void, never, Needs> => todo()
}) {}

// ---------------------------------------------------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------------------------------------------------

type Needs = Node.Making | Node.OnPage | Device

/** What every player takes. A bound prop is asked on each tick, and the sound glides there until the next one. */
export interface Playable {
  /** Loaded when the node joins. When that fails, it is logged and the player stays silent. */
  readonly stream: Stream
  /** Play when the node joins. */
  readonly autoplay?: boolean
  /** Stand still, and go on from there. A player that follows a game node also does while its match is frozen. */
  readonly paused?: Bound<boolean>
  /** 1 by default. Use a `Tween` for one that glides. */
  readonly gain?: Bound<number>
  /** Speed and pitch, above 0. At 2 it is an octave higher. */
  readonly rate?: Bound<number>
  /** Cutoff of a low-pass filter in hertz, at least 10. */
  readonly lowpass?: Bound<number>
  /**
   * How long it takes to come when it begins or goes on, and to go when it stops, pauses, or leaves with its node. So two
   * modes with a player each fade into one another. There is no click without it.
   */
  readonly fade?: Duration.Input
  /** How many times it can sound at once, 1 by default. One more stops the oldest. */
  readonly polyphony?: number
  /** The {@link master} by default. */
  readonly bus?: Bus
  /**
   * Who gives way when the device has no voice left: the lowest, and of those the oldest. A loop that lost its voice goes
   * on when there is one again.
   */
  readonly priority?: number
}

/** What is different this one time. Both multiply with what the player says. */
export interface Shot { readonly gain?: number; readonly rate?: number }

/** What a player offers. */
export interface Playing {
  /**
   * Play from the start. A browser may have locked the device: a loop, and what `autoplay` started, then begin with the first
   * gesture. Any other sound is skipped when it cannot begin within a quarter of a second.
   */
  readonly play: (shot?: Shot) => Effect.Effect<void>
  /** Stop all it plays. */
  readonly stop: Effect.Effect<void>
  /** Whether it plays something, also while it is paused or waits for the device. */
  readonly playing: Effect.Effect<boolean>
  /** A sound came to its end or was skipped. A loop never does, and `stop` is no end. */
  readonly ended: Node.Heard<void>
  /**
   * Start nothing more, fade out what loops, and wait until the rest has ended. Give it to `Node.ending`, so that the last
   * sound of something is heard. A `play` that waits to be confirmed counts. When this is interrupted, the node goes on.
   */
  readonly drain: Effect.Effect<void>
}

export interface PlayerProps extends Playable {
  /** From -1, which is left, to 1. */
  readonly pan?: Bound<number>
}
/** How far a sound carries, in units of the game. It gets softer with the distance from {@link Placed.near} on. */
export interface Placed extends Playable {
  /** Up to here it has its full gain, and at twice as far half of it. 200 in the plane and 10 in space by default. */
  readonly near?: number
  /** From here on it is not heard. 2000 in the plane by default, and no limit in space. */
  readonly far?: number
}

/** Plays a sound that is nowhere, such as music or a click. */
export class Player extends Node.Service<Player>()("Player", {
  make: (_: PlayerProps): Effect.Effect<Playing, never, Needs> => todo()
}) {}
/** Plays a sound where the node is that adds it, in the plane. While that node is nowhere, it is silent and goes on. */
export class Player2D extends Node.Service<Player2D>()("Player2D", {
  make: (_: Placed): Effect.Effect<Playing, never, Needs> => todo()
}) {}
/** Plays a sound where the node is that adds it, in space. While that node is nowhere, it is silent and goes on. */
export class Player3D extends Node.Service<Player3D>()("Player3D", {
  make: (_: Placed): Effect.Effect<Playing, never, Needs> => todo()
}) {}

/**
 * Hears a picture from where the node is that adds it, such as the hero of a game that is seen from above. The first one of
 * a picture is used, and without one its camera hears, which in the plane is the middle of what is shown.
 */
export class Listener2D extends Node.Service<Listener2D>()("Listener2D", {
  make: (): Effect.Effect<void, never, Needs> => todo()
}) {}
/** The same in space. It faces along -z of its node, as a camera does. */
export class Listener3D extends Node.Service<Listener3D>()("Listener3D", {
  make: (): Effect.Effect<void, never, Needs> => todo()
}) {}

// ---------------------------------------------------------------------------------------------------------------------
// The device
// ---------------------------------------------------------------------------------------------------------------------

export class AudioError extends Data.TaggedError("AudioError")<{
  readonly reason: "unavailable" | "decode" | "device"
  readonly cause?: unknown
}> {}

/** What sounds. The program provides it, as `WebAudio.layer` or {@link silent}. It loads the sounds, and nodes do not. */
export class Device extends Context.Service<Device, {
  /** @internal */
  readonly "~arcadekit/Audio/Device": unknown
}>()("arcadekit/Audio/Device") {}

/** Load and decode ahead of the first use, or load the reverb of a bus. It works while the device is locked. */
export const prepare = (
  ..._: readonly (Stream | Bus)[]
): Effect.Effect<void, Asset.LoadError | AudioError, Device | Scope.Scope> => todo()

export interface Stats {
  /** `locked` is before the first gesture, and `suspended` while the page is hidden. */
  readonly state: "locked" | "running" | "suspended" | "closed"
  readonly voices: number
  readonly buses: Readonly<Record<string, { readonly voices: number; readonly gain: number }>>
}
/** How the device is now, for a display or a hint that a click turns the sound on. */
export const stats: Effect.Effect<Stats, never, Device> = undefined as never

/** What a silent device was told. `player` is the name of the node, and `id` one sound of it. */
export type Trace =
  | {
    readonly _tag: "Play"; readonly id: number; readonly player: string; readonly urls: readonly string[]
    readonly gain: number; readonly rate: number
  }
  | { readonly _tag: "Pause" | "Resume" | "Stop" | "End"; readonly id: number; readonly player: string }
  | { readonly _tag: "Change"; readonly id: number; readonly player: string; readonly to: Changed }
  | {
    readonly _tag: "Bus"; readonly bus: string
    readonly to: { readonly gain: number; readonly lowpass?: number; readonly sends: Readonly<Record<string, number>> }
  }
/** What a sound changed to. `at` is seen from the listener. */
export interface Changed {
  readonly gain?: number
  readonly rate?: number
  readonly lowpass?: number
  readonly pan?: number
  readonly at?: { readonly x: number; readonly y: number; readonly z: number }
}
/** A device for tests and tools. It loads no files, and plays every clip for `duration` on the clock of Effect. */
export const silent = (_: {
  readonly locked?: boolean
  readonly duration?: Duration.Input
  readonly maxVoices?: number
  readonly trace?: (event: Trace) => void
} = {}): Layer.Layer<Device> => todo()
