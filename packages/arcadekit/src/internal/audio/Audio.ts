/**
 * Sound as a part of a page. A node says what is heard, as it says with `Draw2D` and `Draw3D` what is seen.
 *
 * This takes the place of `arcadekit/audio` once all of it is here. Until then only its tests import it. What is planned is
 * in `design/audio/DESIGN.md`.
 */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Asset } from "../../assets/index.js"
import type { Bound } from "../../browser/Renderer.js"
import * as Node from "../../Node.js"
import * as Node2D from "../../Node2D.js"
import * as Node3D from "../../Node3D.js"
import { limitOf, Mixer } from "./desk.js"
import type { AudioError, Bus, BusSettings, Clip, Stats, Stream } from "./device.js"
import { hearing, type Point } from "./places.js"
import { gainOf, sounding } from "./sound.js"

export { Mixer } from "./desk.js"
export { AudioError, type Bus, type BusSettings, type Clip, type Master, master, type State, type Stats, type Stream } from "./device.js"
export type { Point } from "./places.js"
export { silent, type SilentSettings, type Trace } from "./silent.js"

/**
 * Declare a bus, as a constant beside the sounds that use it. Everything goes on to the {@link master}.
 *
 * @category Buses
 * @since 1.0.0-alpha.3
 */
export const bus = (name: string, settings: BusSettings = {}): Bus => {
  if (settings.gain !== undefined) gainOf(settings.gain)
  if (settings.maxVoices !== undefined) limitOf(settings.maxVoices)
  return { ...settings, _tag: "Bus", name }
}

/**
 * Play this address while it loads, such as a long piece of music. It has no exact start, and it keeps its pitch at another
 * `rate`. A server of another origin has to allow the request.
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export const stream = (url: string): Stream => ({ kind: "stream", url })

/** How far a sound carries, in the units of its space. */
export interface Reach<At> {
  /** Up to here all of it is heard, and at twice as far half of it. 200 in the plane and 1 in space by default. */
  readonly near?: number
  /** From here on nothing is heard of it, and it takes no voice. Without this it only gets quieter. */
  readonly far?: number
  /** Where it is, seen from the node. Without this it is where the node is. */
  readonly at?: At
}
function pointOf(space: Point["space"], { near, far = Infinity, at }: Reach<unknown>, usual: number): Point {
  const from = near ?? usual
  if (!(from > 0 && from < Infinity)) throw new RangeError(`\`near\` is ${from}, and has to be above 0`)
  if (!(far > from)) throw new RangeError(`\`far\` is ${far}, and has to be more than \`near\`, which is ${from}`)
  return { space, near: from, far, at }
}

/**
 * From where this node is in the plane, for the `from` of a {@link Sound}. It gets quieter with the distance, and what is
 * at the left of the ears is heard at the left. Nothing has to move it: it goes where the node goes.
 *
 * The current camera of the picture hears it, or what says {@link ears2D}. In a plane without a camera that is the middle
 * of what is seen. The distance is one of the plane, so a zoom changes nothing. While the node is nowhere, it goes on in
 * silence.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const point2D = (reach: Reach<Node2D.At> = {}): Point => pointOf(Node2D.space, reach, 200)
/**
 * The same in space, where the ears turn with the camera, or with what says {@link ears3D}. A picture without a camera is
 * heard from its origin. What is behind the ears is heard as what is in front of them.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * class Kart extends Node.Service<Kart>()("Kart", {
 *   make: Effect.gen(function*() {
 *     const speed = yield* Node.state(0)
 *     yield* Node3D.place({ x: 0, y: 0, z: 0 })
 *     return { speed: speed.get }
 *   })
 * }) {}
 *
 * export class KartView extends Node.Service<KartView>()("KartView", {
 *   make: (kart: Node.Observed<typeof Kart>) => Audio.Sound.add("Engine", {
 *     clip: Asset.sound("/engine.ogg"), loop: true,
 *     from: Audio.point3D({ near: 6, far: 150 }),
 *     rate: Effect.map(kart.speed, speed => 0.8 + speed / 50)
 *   })
 * }) {}
 * ```
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const point3D = (reach: Reach<Node3D.At> = {}): Point => pointOf(Node3D.space, reach, 1)

/**
 * Hear the plane from this node and not from its camera, such as from a hero whom the camera looks down on. It counts for
 * the picture that the node is in, for as long as the node is there. Of several ones the first in the tree hears.
 *
 * Left and right stay those of the picture, however the node turns. For a `Node.box` it is a part of what the box is:
 * `Node.box("Hero", Effect.andThen(Node2D.place(at), Audio.ears2D), …)`.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const ears2D: Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> = hearing(Node2D.space)
/**
 * Hear space from this node and not from its camera, such as from a driver. The ears turn with the node, and look along -z
 * of it as a camera does.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const ears3D: Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> = hearing(Node3D.space)

/** Where a sound comes from: a place in a picture, or two sides without one. */
type Side =
  | { /** A place that goes with the node: {@link point2D} or {@link point3D}. */ readonly from: Point; readonly pan?: never }
  | { readonly from?: never; /** From -1, which is left, to 1. */ readonly pan?: Bound<number> }

/**
 * The props of a {@link Sound}. One that is an Effect is asked on each tick.
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export type SoundProps = Side & {
  readonly clip: Clip | Stream
  /** Start over at the end. */
  readonly loop?: boolean
  /**
   * Whether it plays, which it does unless this says otherwise. While it does not, it holds its place and goes on from
   * there. It is asked of the tick that every machine agrees on.
   */
  readonly playing?: Bound<boolean>
  /**
   * Linear, and 1 is as it was recorded. It is asked of the tick that every machine agrees on, because it can turn silence
   * into sound.
   */
  readonly gain?: Bound<number>
  /** Speed and pitch together: 2 is an octave higher and twice as fast. Use `playing` to hold a sound, and not 0. */
  readonly rate?: Bound<number>
  /** Cutoff of a low-pass filter in hertz, at least 10. */
  readonly lowpass?: Bound<number>
  /** How long it takes to come in, to go out and to reach a new `gain`. */
  readonly fade?: Duration.Input
  /** The {@link master} unless this says otherwise. */
  readonly bus?: Bus
  /**
   * Who gives way when there are more sounds than voices: the one with the lowest priority, and of those the oldest. 0 by
   * default. A sound that lost its voice goes on in silence, and is heard again as soon as there is room.
   */
  readonly priority?: number
}

/**
 * Something that goes on: a loop, music, a voice-over. It is heard while its node is there, once and from its start. It
 * fades out after the node is gone, so two modes with a track each crossfade. A new node is how it starts over.
 *
 * Where it is in the clip is its own, and a voice of the device only makes it heard. One that is held, silent or too far
 * away takes none, and is right where it would be when it is heard again.
 *
 * A browser keeps the device locked until the first gesture of the player. Time stands still for a sound until then, so it
 * is heard from its first sample with that gesture. It stands still while the page is hidden too.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Mode, Node } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * const music = Audio.bus("music", { gain: 0.6 })
 * const track = (url: string) => ({ clip: Asset.sound(url), loop: true, bus: music, fade: "1 second" }) as const
 *
 * export class Band extends Node.Service<Band>()("Band", {
 *   make: Effect.gen(function*() {
 *     const phase = yield* Mode.make<{ Title: void; Race: void }>()("Phase", "Title", () => ({
 *       Title: Audio.Sound.add("Theme", track("/theme.ogg")),
 *       Race: Audio.Sound.add("Drive", track("/drive.ogg"))
 *     }))
 *     return { race: phase.go("Race") }
 *   })
 * }) {}
 * ```
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export class Sound extends Node.Service<Sound>()("Sound", {
  make: (props: SoundProps): Effect.Effect<{
    /** It came to its end, or it cannot be loaded, so nobody waits for good. A loop never ends. */
    readonly ended: Node.Heard<void>
  }, never, Node.Making | Node.OnPage | Mixer> => sounding(props)
}) {}

/**
 * Wait until these are loaded and decoded, and keep them for this scope. A locked device allows it. A sound loads what it
 * plays itself, so this is for a loading screen, or to do something else when it fails.
 *
 * @category Devices
 * @since 1.0.0-alpha.3
 */
export const prepare = (...clips: readonly Clip[]): Effect.Effect<void, Asset.LoadError | AudioError, Mixer | Scope.Scope> =>
  Effect.flatMap(Mixer, ({ driver }) => Effect.forEach(clips, driver.load, { concurrency: "unbounded", discard: true }))

/**
 * How the device is right now, such as for a hint that a click turns the sound on.
 *
 * @category Devices
 * @since 1.0.0-alpha.3
 */
export const stats: Effect.Effect<Stats, never, Mixer> = Effect.map(Mixer, desk => desk.stats())
