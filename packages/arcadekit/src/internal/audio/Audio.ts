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
import { limitOf, Mixer } from "./desk.js"
import type { AudioError, Bus, BusSettings, Clip, Stats, Stream } from "./device.js"
import { gainOf, sounding } from "./sound.js"

export { Mixer } from "./desk.js"
export { AudioError, type Bus, type BusSettings, type Clip, type Master, master, type State, type Stats, type Stream } from "./device.js"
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

/**
 * The props of a {@link Sound}. One that is an Effect is asked on each tick.
 *
 * @category Sounds
 * @since 1.0.0-alpha.3
 */
export interface SoundProps {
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
  /** From -1, which is left, to 1. */
  readonly pan?: Bound<number>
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
 * Its place in the clip is its own, and a voice of the device only makes it heard. One that is held, silent or without a
 * voice takes none, and is right where it would be when it is heard again.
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
