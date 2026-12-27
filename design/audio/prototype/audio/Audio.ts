/**
 * Sound as part of a page. A node says what is heard where it is, as it says with `Draw2D` and `Draw3D` what is seen.
 *
 * - {@link Sound} is what goes on: music, an engine, a voice-over. It is a node, and it is heard while it is there.
 * - {@link cue} is what happens: a shot, a click. This node plays it each time a signal is told.
 * - {@link mix} is what this node does to a bus while it is there: a volume, a pause menu, a duck.
 *
 * **Whether** something is heard is asked of the tick that every machine agrees on, and **how** it sounds is asked of
 * what the page shows. So a tick that is rolled back never makes a sound, and an engine does not lag behind its picture.
 */
import { type Duration, Effect, type Scope } from "effect"
import { Node, Node2D, Node3D } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { AudioError, Bus, Clip, Master, Point, Send, Stats, Stream } from "./device.ts"
import { cued, heardFrom, instep, mixed, Mixer, sounding } from "./nodes.ts"

export { AudioError, type Bus, type BusSettings, type Clip, type Point, type Send, type Stats, type Stream } from "./device.ts"
export { Mixer } from "./nodes.ts"
export { silent, type SilentSettings, type Trace } from "./silent.ts"

/** A value, or what this node asks for it on each tick. */
export type Bound<A> = A | Node.Reading<A>
type Needs = Node.Making | Node.OnPage | Mixer

/** Play this while it loads, such as a long piece of music. It has no exact start. Another origin has to allow the request. */
export const stream = (url: string): Stream => ({ kind: "stream", url })

// ---------------------------------------------------------------------------------------------------------------------
// Where a sound is
// ---------------------------------------------------------------------------------------------------------------------

/** How far a sound carries, in the units of its space. */
export interface Reach<At> {
  /** Up to here it is heard in full, and at twice as far half of it. 200 in the plane and 1 in space by default. */
  readonly near?: number
  /** From here on it is not heard at all, and takes no voice. Without it, it only gets quieter. */
  readonly far?: number
  /** Where it is, seen from the node. Without it, it is where the node is. */
  readonly at?: At
}
/**
 * From where this node is, in the plane. Left of the ears it is left, and farther away it is quieter. It is heard by the
 * camera of the picture, or by what says {@link ears2D}. While the node is nowhere it is not drawn, and this is not heard.
 */
export const point2D = ({ near = 200, ...reach }: Reach<Node2D.At> = {}): Point => ({ space: Node2D.space, near, ...reach })
/** The same in space, where the ears turn with the camera. */
export const point3D = ({ near = 1, ...reach }: Reach<Node3D.At> = {}): Point => ({ space: Node3D.space, near, ...reach })

/** Hear the plane from this node and not from its camera, such as from a hero whom the camera looks down on. */
export const ears2D: Effect.Effect<void, never, Needs> = heardFrom(Node2D.space)
/** The same in space. The ears face along -z of this node, as a camera does. */
export const ears3D: Effect.Effect<void, never, Needs> = heardFrom(Node3D.space)

// ---------------------------------------------------------------------------------------------------------------------
// What is heard
// ---------------------------------------------------------------------------------------------------------------------

/** Where a sound comes from: a point of a picture, or two sides without a picture. It is one or the other. */
type Side<N> =
  | { readonly from: Point; readonly pan?: never }
  | { readonly from?: never; /** From -1, which is left, to 1. */ readonly pan?: N }

interface Through {
  /** {@link master} unless this says otherwise. */
  readonly bus?: Bus
  /** Who gives way when there are more sounds than voices: the lowest one, and of those the oldest. 0 by default. */
  readonly priority?: number
}

export type SoundProps = Through & Side<Bound<number>> & {
  readonly clip: Clip | Stream
  /** Start over at the end. */
  readonly loop?: boolean
  /**
   * Whether it plays, which it does unless this says otherwise. While it does not, it holds its place and goes on from
   * there. It is asked of the confirmed tick.
   */
  readonly playing?: Bound<boolean>
  /** Linear, and 1 is as it was recorded. It is asked of the confirmed tick, because it can turn silence into sound. */
  readonly gain?: Bound<number>
  /** Speed and pitch together: 2 is an octave higher and twice as fast. Above 0. A stream keeps its pitch. */
  readonly rate?: Bound<number>
  /** Cutoff of a low-pass filter in hertz. */
  readonly lowpass?: Bound<number>
  /** How long it takes to come in, to go out and to reach a new `gain`. */
  readonly fade?: Duration.Input
}

/**
 * Something that goes on: a loop, music, a voice-over. One node plays it once, from its start. It ends with the node, and
 * fades out after the node is gone. So two modes with a track each crossfade, and a new node is how it starts over.
 *
 * Its place in the clip is the node's own. A voice of the device only makes it heard, so it can lose its voice, be held
 * or be silent, and is right where it would be when it is heard again.
 *
 * Until the player's first gesture the browser keeps the device locked, and time stands still for the node. It is heard
 * from its first sample with that gesture. While the page is hidden time stands still too. What is about a moment, such
 * as the bell of a message, is a {@link cue}.
 */
export class Sound extends Node.Service<Sound>()("Sound", {
  make: (props: SoundProps): Effect.Effect<{
    /** It came to its end, or it cannot be loaded. A loop never ends, and one that was cut off did not either. */
    readonly ended: Node.Heard<void>
  }, never, Needs> => sounding(props) as never
}) {}

/** How one shot sounds. What is told says it once, so nothing here is bound. */
export type Shot = Through & Side<number> & {
  readonly gain?: number
  readonly rate?: number
  readonly lowpass?: number
}

/**
 * A signal that no rollback takes back: what a match has `heard`, what a node of the page tells, or the `confirmed` of a
 * signal of a followed node. That signal itself is told for a prediction as well, so it is not one of these.
 */
export type Sure<A> = Node.Heard<A> & { readonly confirmed?: never }

/**
 * Play a clip each time a signal is told. Of several clips it is another one each time. The clips load with this node, so
 * the first shot is on time. Give a function to say how a shot sounds from what was told, with nothing for no shot. What
 * such a function asks a game node is of the confirmed tick.
 *
 * A shot plays to its end, also when this node is gone by then. It is on time or not at all: when the device is locked or
 * still loads the clip it waits a fifth of a second and is then dropped. So the click that unlocks the device is heard,
 * and nothing piles up before it.
 *
 * The last thing that a game node says is heard as well, although this node is gone when it is confirmed.
 */
export const cue = <A, R = never, R2 = never>(
  signal: Sure<A> | Effect.Effect<Sure<A>, never, R2>,
  clip: Clip | readonly [Clip, ...Clip[]],
  shot: Shot | ((value: A) => Shot | undefined | Effect.Effect<Shot | undefined, never, R>) = {}
): Effect.Effect<void, never, Node.Current | Node.Making | Node.OnPage | Mixer | Node.Deferred<R> | Node.Deferred<R2>> =>
  cued(signal, clip, shot as never) as never

/**
 * Keep the sounds below this node in step, such as the layers of adaptive music. Those that are there from the start begin
 * on the same sample, once all of them are loaded. One that comes later, or plays again, joins where the others are. The
 * time they share stands still while none of them plays.
 *
 * They have one `rate`, which is given here. Their clips have one length or a multiple of it. A stream has no exact start,
 * so it cannot be one of them. Put them on one bus, because a compressor delays its bus by 6 ms.
 */
export const inStep = ({ rate = 1 }: { readonly rate?: Bound<number> } = {}): Effect.Effect<void, never, Needs> => instep(rate) as never

// ---------------------------------------------------------------------------------------------------------------------
// Buses
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Declare a bus, as a constant beside the sounds that use it. Its settings are how it is while no node changes it. It can
 * only send to one that is declared above it, so these never go in a circle.
 */
export const bus = (name: string, settings: Omit<Bus, "_tag" | "name"> = {}): Bus => ({ ...settings, _tag: "Bus", name })
/** What everything goes through. */
export const master: Master = { _tag: "Master", name: "master" }

export interface MixProps {
  /** Multiplies the gain of the bus, and what other nodes make of it. 0 is silent. Asked of the confirmed tick. */
  readonly gain?: Bound<number>
  /** Cutoff of a low-pass filter in hertz. The lowest one that a node asks for counts. */
  readonly lowpass?: Bound<number>
  /** Feed another bus as well. The highest gain that a node asks for counts. */
  readonly sends?: readonly Send<Bound<number>>[]
  /** How long the bus takes to get there, and back when this node goes. */
  readonly fade?: Duration.Input
}
/**
 * Change a bus for as long as this node is there, or the mode that says it: a volume, a duck while somebody speaks, a
 * filter while a menu is open. Nobody has to know what it was before, or who else changes it.
 */
export const mix = (bus: Bus | Master, props: MixProps): Effect.Effect<void, never, Needs> => mixed(bus, props) as never

// ---------------------------------------------------------------------------------------------------------------------
// The device
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Wait until these are loaded and decoded, and keep them for this scope. A locked device allows it. Nodes load what they
 * play themselves, so this is for a loading screen, or to do something else when it fails.
 */
export const prepare = (...clips: readonly Clip[]): Effect.Effect<void, Asset.LoadError | AudioError, Mixer | Scope.Scope> =>
  Effect.flatMap(Mixer, ({ desk }) => Effect.forEach(clips, clip => desk.load(clip), { concurrency: "unbounded", discard: true }))
/** How the device is right now, such as for a hint that a click turns the sound on. */
export const stats: Effect.Effect<Stats, never, Mixer> = Effect.map(Mixer, ({ desk }) => desk.stats())
