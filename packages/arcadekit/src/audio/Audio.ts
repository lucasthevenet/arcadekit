/**
 * Sound as a part of a page. A node says what is heard, as it says with `Draw2D` and `Draw3D` what is seen.
 */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Asset } from "../assets/index.js"
import type { Bound } from "../browser/Renderer.js"
import * as Node from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import { compressing, cutoffOf, gainOf } from "../internal/audio/ask.js"
import { limitOf, Mixer } from "../internal/audio/desk.js"
import type { AudioError, Bus, BusSettings, Clip, Master, Send, Stats, Stream } from "../internal/audio/device.js"
import { mixing } from "../internal/audio/mix.js"
import { hearing, type Point } from "../internal/audio/places.js"
import { cueing } from "../internal/audio/shot.js"
import { sounding } from "../internal/audio/sound.js"
import { stepping } from "../internal/audio/step.js"

export { Mixer } from "../internal/audio/desk.js"
export {
  AudioError, type Bus, type BusSettings, type Clip, type Compressor, type Master, master, type Reverb, type Send, type State, type Stats,
  type Stream
} from "../internal/audio/device.js"
export type { Point } from "../internal/audio/places.js"
export { silent, type SilentSettings, type Trace } from "../internal/audio/silent.js"

/**
 * Declare a bus, as a constant beside the sounds that use it. Everything goes on to the {@link master}.
 *
 * A sound passes its compressor, its reverb, its gain and then its filter. The sends come last, so a bus that is quiet or
 * muffled sends less as well. What changes while the page runs is for {@link mix}.
 *
 * @example
 * ```ts
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * export const music = Audio.bus("music", { gain: 0.8, compressor: { threshold: -18, ratio: 4 } })
 * export const hall = Audio.bus("hall", { reverb: { impulse: Asset.sound("/hall.wav") } })
 * export const effects = Audio.bus("effects", { maxVoices: 12, sends: [{ to: hall, gain: 0.3 }] })
 * ```
 *
 * @category Buses
 * @since 1.0.0-alpha.3
 */
export const bus = (name: string, settings: BusSettings = {}): Bus => {
  const { gain, lowpass, compressor, reverb, sends = [] } = settings
  if (name === "master") throw new TypeError("Every bus goes on to the master, and `Audio.master` is that one")
  for (const one of [gain, reverb?.wet, reverb?.dry, ...sends.map(it => it.gain)]) if (one !== undefined) gainOf(one)
  if (lowpass !== undefined) cutoffOf(lowpass)
  if (compressor) compressing(compressor)
  if (settings.maxVoices !== undefined) limitOf(settings.maxVoices)
  return { ...settings, _tag: "Bus", name }
}

/**
 * What a {@link mix} asks of a bus. What is an Effect is asked on each tick.
 *
 * @category Buses
 * @since 1.0.0-alpha.3
 */
export interface MixProps {
  /**
   * Linear. It multiplies the gain of the bus and what other nodes ask for, and at 0 the bus is silent. It is asked of the
   * tick that every machine agrees on, because it can turn silence into sound.
   */
  readonly gain?: Bound<number>
  /** Cutoff of a low-pass filter in hertz, at least 10. The lowest one that anybody asks for counts. */
  readonly lowpass?: Bound<number | undefined>
  /** Feed another bus as well. The highest gain that anybody asks for counts. */
  readonly sends?: readonly Send<Bound<number>>[]
  /** How long the bus takes to get there, and back when this node goes. Without it there is no wait, and no click either. */
  readonly fade?: Duration.Input
}
/**
 * Change a bus for as long as this node is there: a volume that the player chose, music that goes down while somebody
 * speaks, a filter while a menu is open. When the node goes, or its mode is left, what it asked for goes with it, and
 * nobody has to know how the bus was before or who else changes it.
 *
 * Two of them count together: gains multiply, and of the filters and the sends the strongest one counts. For a followed
 * game node it counts from when every machine agrees that the node is there until they agree on its end.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Mode, Node, Seat } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * const hall = Audio.bus("hall", { reverb: { impulse: Asset.sound("/hall.wav") } }), music = Audio.bus("music")
 * const Menu = Input.actions("Menu", { Pause: Input.button(), Quieter: Input.button() })
 *
 * export class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const volume = yield* Node.state(1)
 *     yield* Node.connect(Seat.anyone.pressed(Menu.Quieter), () => volume.update(now => Math.max(0, now - 0.1)))
 *     yield* Audio.mix(Audio.master, { gain: volume.get })
 *     yield* Mode.make<{ Play: void; Pause: void }>()("Phase", "Play", phase => ({
 *       Play: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Pause")),
 *       Pause: Effect.gen(function*() {
 *         yield* Audio.mix(music, { lowpass: 500, gain: 0.6, sends: [{ to: hall, gain: 0.5 }], fade: "250 millis" })
 *         yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Play"))
 *       })
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Buses
 * @since 1.0.0-alpha.3
 */
export const mix = <B extends Bus | Master>(
  bus: B, props: MixProps & (B extends Master ? { /** There is nothing behind the master. */ readonly sends?: never } : unknown)
): Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> => mixing(bus, props)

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
export const ears2D: Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> = hearing(Node2D.space, "Audio.ears2D")
/**
 * Hear space from this node and not from its camera, such as from a driver. The ears turn with the node, and look along -z
 * of it as a camera does.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const ears3D: Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> = hearing(Node3D.space, "Audio.ears3D")

/** Where a sound comes from: a place in a picture, or two sides without one. */
type Side<Pan> =
  | { /** A place that goes with the node: {@link point2D} or {@link point3D}. */ readonly from: Point; readonly pan?: never }
  | { readonly from?: never; /** From -1, which is left, to 1. */ readonly pan?: Pan }

/**
 * The props of a {@link Sound}. One that is an Effect is asked on each tick.
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export type SoundProps = Side<Bound<number>> & {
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
    /**
     * Where it is in its clip as the player hears it, in seconds and with the delay of the speaker. It answers for the
     * moment that asks: the displayed frame in a drawing, the end of the tick in a handler, and the click in a view.
     * Give it the `ago` of a press, and it says what was heard when that went down.
     *
     * It is 0 until the first sample is heard, and stands still while the sound does. A loop starts over at 0.
     */
    readonly position: (ago?: number) => Node.Reading<number>
  }, never, Node.Making | Node.OnPage | Mixer> => sounding(props)
}) {}

/**
 * Keep the sounds below this node in step, such as the layers of one piece of music. They have one clock, so all of them
 * start on the same sample once all are loaded. One that comes later, or comes back from silence, joins where the others are.
 *
 * Fade a layer in with its `gain`, or let a mode add it. Hold all of them with the `playing` of each. When no layer plays
 * any more, the clock stands still. `rate` is that of all of them. Of a stream nobody knows where it is, so it cannot be one.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Mode, Node } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * const layer = (url: string) => ({ clip: Asset.sound(url), loop: true, fade: "700 millis" }) as const
 *
 * export class Score extends Node.Service<Score>()("Score", {
 *   make: Effect.gen(function*() {
 *     const danger = yield* Node.state(false)
 *     yield* Audio.inStep({ rate: Effect.map(danger.get, danger => danger ? 1.05 : 1) })
 *     yield* Audio.Sound.add("Calm", layer("/calm.ogg"))
 *     yield* Audio.Sound.add("Chase", { ...layer("/chase.ogg"), gain: Effect.map(danger.get, danger => danger ? 1 : 0) })
 *     const guest = yield* Mode.make<{ Alone: void; Boss: void }>()("Guest", "Alone", () => ({
 *       Alone: Effect.void,
 *       Boss: Audio.Sound.add("Drums", layer("/drums.ogg"))
 *     }))
 *     return { alarm: danger.set(true), boss: guest.go("Boss") }
 *   })
 * }) {}
 * ```
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export const inStep = ({ rate = 1 }: {
  /** Speed and pitch of all of them: 2 is an octave higher and twice as fast. */
  readonly rate?: Bound<number>
} = {}): Effect.Effect<void, never, Node.Making | Node.OnPage | Mixer> => stepping(rate)

/**
 * How one shot of a {@link cue} sounds. It is said once, so nothing here is bound.
 *
 * @category Shots
 * @since 1.0.0-alpha.3
 */
export type Shot = Side<number> & {
  /** Linear, and 1 is as it was recorded. */
  readonly gain?: number
  /** Speed and pitch together: 2 is an octave higher and twice as fast. */
  readonly rate?: number
  /** Cutoff of a low-pass filter in hertz, at least 10. */
  readonly lowpass?: number
  /** The {@link master} unless this says otherwise. */
  readonly bus?: Bus
  /** Who gives way when there are more sounds than voices, as for a {@link Sound}. A shot that gives way is over. */
  readonly priority?: number
}

/**
 * A signal that no rollback takes back: what a match has `heard`, a press at this machine, what a node of the page tells, or
 * the `confirmed` of a signal of a followed node. That signal itself is told for a prediction as well, so it is not one.
 *
 * @category Shots
 * @since 1.0.0-alpha.3
 */
export type Sure<A> = Node.Heard<A> & { readonly confirmed?: never }

/**
 * Something that happens: play a clip each time a signal is told, for as long as this node is there. Of several clips it is
 * another one each time. They load with the node, so that the first shot is on time.
 *
 * Give a function to say how a shot sounds from what was told, with nothing for no shot. What it asks a game node is of the
 * last tick that every machine agrees on.
 *
 * A shot plays to its end, also when the node is gone by then. It is on time or not at all: while the device is locked or
 * the clip still loads, the last one waits for a fifth of a second. So the click that unlocks the device is heard, and
 * nothing piles up before it. While the page is hidden there are no shots.
 *
 * The last word of a followed game node is heard too, from where it was, although the node here is gone when every machine
 * agrees on it. Before they agree that the game node is there at all, nothing is heard here, a press neither.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Message, Node, Seat, type Session } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * class Lap extends Message.make("Lap") {}
 * class Kart extends Node.Service<Kart>()("Kart", {
 *   make: Effect.gen(function*() {
 *     const crashed = yield* Node.signal<number>()
 *     yield* Node.every("5 seconds", Node.announce(new Lap()))
 *     return { crashed }
 *   })
 * }) {}
 * const Race = Node.simulation(Kart, { emits: [Lap] })
 * const Ui = Input.actions("Ui", { Open: Input.button() })
 *
 * export class KartView extends Node.Service<KartView>()("KartView", {
 *   make: (kart: Node.Observed<typeof Kart>) =>
 *     Audio.cue(kart.crashed.confirmed, [Asset.sound("/crash-1.ogg"), Asset.sound("/crash-2.ogg")],
 *       force => ({ from: Audio.point2D(), gain: force }))
 * }) {}
 * export class Sounds extends Node.Service<Sounds>()("Sounds", {
 *   make: Effect.fn(function*({ match }: { readonly match: Session.MatchOf<typeof Race> }) {
 *     yield* Audio.cue(match.heard(Lap), Asset.sound("/bell.ogg"), { priority: 5 })
 *     yield* Audio.cue(Seat.anyone.pressed(Ui.Open), Asset.sound("/click.ogg"))
 *   })
 * }) {}
 * ```
 *
 * @category Shots
 * @since 1.0.0-alpha.3
 */
export const cue = <A, R = never, R2 = never>(
  signal: Sure<A> | Effect.Effect<Sure<A>, never, R2>, clip: Clip | readonly [Clip, ...Clip[]],
  shot: Shot | ((value: A) => Shot | undefined | Effect.Effect<Shot | undefined, never, R>) = {}
): Effect.Effect<void, never, Node.Current | Node.Making | Node.OnPage | Mixer | Node.Deferred<R> | Node.Deferred<R2>> =>
  cueing(signal, clip, shot) as never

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
