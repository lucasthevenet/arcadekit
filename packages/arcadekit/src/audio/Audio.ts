import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type { Asset } from "../assets/index.js"
import type { AudioError, Clip, Options, Part, Position, Service, Voice } from "./driver.js"
import { makeSilent, type SilentSettings } from "./silent.js"

export * from "./driver.js"
export { make } from "./mixer.js"
export { makeSilent, type SilentSettings, type Trace } from "./silent.js"

export class Mixer extends Context.Service<Mixer, Service>()("arcadekit/Audio/Mixer") {}

export const silent = (settings?: SilentSettings) => Layer.effect(Mixer, makeSilent(settings))
export const stats = Effect.flatMap(Mixer, mixer => mixer.stats)
export const unlock = Effect.flatMap(Mixer, mixer => mixer.unlock)
export const suspend = Effect.flatMap(Mixer, mixer => mixer.suspend)
export const prepare = (clip: Clip) => Effect.flatMap(Mixer, mixer => mixer.prepare(clip))
export const listener = (position: Position) => Effect.flatMap(Mixer, mixer => mixer.listener(position))
export const play = (clip: Clip, options?: Options) => Effect.flatMap(Mixer, mixer => mixer.play(clip, options))

/**
 * Start several clips on the same sample, such as the layers of adaptive music, which must stay in step.
 *
 * Nothing sounds until every clip is loaded and decoded. All of them start or none does:
 *
 * - While the device is locked or suspended this fails with reason `"suspended"`, before it loads anything.
 * - When one clip fails to load, this fails with its error and releases the others. To play without a layer that is
 *   missing, `prepare` each clip first and leave out the ones that fail.
 * - When the voice limits leave no room for all of them, this fails with reason `"limit"` and stops no other voice. As
 *   for `play`, room is what is free and what voices of the same or a lower priority hold.
 *
 * The voices are independent once they play. Loops stay in step as long as they have the same rate and length.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Asset } from "arcadekit/assets"
 * import { Audio } from "arcadekit/audio"
 *
 * const layer = { bus: "music", loop: true, priority: 10 }
 *
 * export const duel = Effect.gen(function*() {
 *   const [calm, fight] = yield* Audio.playTogether([
 *     { clip: Asset.sound("/calm.ogg"), ...layer },
 *     { clip: Asset.sound("/fight.ogg"), ...layer, gain: 0 }
 *   ])
 *   return { calm, fight }
 * })
 * ```
 *
 * @category Playback
 * @since 1.0.0-alpha.3
 */
export const playTogether = <const T extends readonly Part[]>(parts: T) =>
  Effect.flatMap(Mixer, mixer => mixer.playTogether(parts))
export const stream = (url: string, options?: Options) => Effect.flatMap(Mixer, mixer => mixer.stream(url, options))

export function bus(name: string) {
  return {
    gain: (gain: number) => Effect.flatMap(Mixer, mixer => mixer.fade(name, gain, 0)),
    fade: (gain: number, ms: number) => Effect.flatMap(Mixer, mixer => mixer.fade(name, gain, ms)),
    mute: (muted: boolean) => Effect.flatMap(Mixer, mixer => mixer.mute(name, muted)),
    /**
     * Fade the cutoff of the low-pass filter of this bus, in hertz. 500 muffles music behind a menu and 20000 opens it
     * again. A bus without `lowpass` in its settings gets its filter on the first call.
     */
    lowpass: (frequency: number, ms = 0) => Effect.flatMap(Mixer, mixer => mixer.lowpass(name, frequency, ms)),
    /** Fade the gain at which this bus also feeds the bus `to`, such as a shared reverb. */
    send: (to: string, gain: number, ms = 0) => Effect.flatMap(Mixer, mixer => mixer.send(name, to, gain, ms)),
    /** Load the impulse response of the reverb of this bus, which is silent until then. A locked device allows it. */
    prepare: Effect.flatMap(Mixer, mixer => mixer.prepareBus(name))
  }
}

/** Hold an attenuation for this scope. The strongest active duck wins. */
export const duck = (name: string, factor: number, ms = 0) =>
  Effect.flatMap(Mixer, mixer => mixer.duck(name, factor, ms))

export const snapshot = (levels: Readonly<Record<string, number>>, ms = 0) =>
  Effect.flatMap(Mixer, mixer => Effect.forEach(Object.entries(levels),
    ([name, gain]) => mixer.fade(name, gain, ms), { discard: true }))

/**
 * One sound, started and forgotten: what a node of a page gives to `Node.fork`.
 *
 * A handler cannot wait for a device, so this never fails and answers nothing. The voice is released when it ends, and no
 * later than the node that forked it. A sound that outlives what it is about, as the last shot of a level that just ended
 * should, is forked by a node above that.
 *
 * A node that cues on what it `heard` of a match sounds it exactly once: it hears an announcement only when the session
 * confirms the tick, so a prediction that is rolled back never reaches a cue at all. A cue for a press, or for what a node
 * reads with `match.predicted`, sounds what this machine believes right now, which is what a local sound is for.
 *
 * @example
 * ```ts
 * import { Message, Node, type Session } from "arcadekit"
 * import { Audio } from "arcadekit/audio"
 *
 * declare const ping: Audio.Clip
 * class Scored extends Message.make("Scored") {}
 * class Court extends Node.Service<Court>()("Court", {
 *   make: () => Node.every("5 seconds", Node.announce(new Scored()))
 * }) {}
 * const Rally = Node.simulation(Court, { emits: [Scored] })
 *
 * export class Sounds extends Node.Service<Sounds>()("Sounds", {
 *   make: ({ match }: { readonly match: Session.MatchOf<typeof Rally> }) =>
 *     Node.connect(match.heard(Scored), () => Node.fork(Audio.cue(ping, { bus: "sfx" })))
 * }) {}
 * ```
 *
 * @category Cues
 * @since 1.0.0-alpha.3
 */
export const cue = (
  clip: Clip,
  options: Options & { readonly onError?: (error: AudioError | Asset.LoadError) => void } = {}
): Effect.Effect<void, never, Mixer | Asset.Store> =>
  Effect.scoped(Effect.flatMap(play(clip, options), voice => voice.awaitEnd)).pipe(
    Effect.catch(error =>
      options.onError ? Effect.sync(() => options.onError!(error)) : Effect.logWarning(error)
    ),
    Effect.asVoid
  )

export interface Track extends Options {
  readonly fadeMs?: number
}

export interface Music {
  readonly transition: {
    (url: string, options?: Track): Effect.Effect<Voice, AudioError>
    (source: Clip | string, options?: Track): Effect.Effect<Voice, AudioError | Asset.LoadError, Asset.Store>
  }
  readonly stop: Effect.Effect<void>
}

/** A scoped music controller. URLs stream, while asset references use decoded buffers. */
export const music: Effect.Effect<Music, never, Scope.Scope | Mixer> = Effect.gen(function*() {
  const mixer = yield* Mixer
  const owner = yield* Effect.scope
  const lock = Semaphore.makeUnsafe(1)
  const fading = new Set<Voice>()
  let current: Voice | undefined
  function transition(url: string, options?: Track): Effect.Effect<Voice, AudioError>
  function transition(source: Clip | string, options?: Track): Effect.Effect<Voice, AudioError | Asset.LoadError, Asset.Store>
  function transition(source: Clip | string, options: Track = {}) {
    return lock.withPermit(Effect.gen(function*() {
      const { fadeMs = 500, gain = 1 } = options
      if (!Number.isFinite(fadeMs) || fadeMs < 0 || !Number.isFinite(gain) || gain < 0) {
        throw new RangeError("Invalid music transition")
      }
      const config = { bus: "music", loop: true, ...options, gain: fadeMs ? 0 : gain }
      const start = typeof source === "string" ? mixer.stream(source, config) : mixer.play(source, config)
      return yield* Effect.uninterruptibleMask(restore => Effect.gen(function*() {
        const next = yield* restore(start.pipe(Scope.provide(owner)))
        const previous = current
        current = next
        if (fadeMs) yield* next.fade(gain, fadeMs)
        if (previous) {
          if (fadeMs) {
            fading.add(previous)
            yield* previous.fade(0, fadeMs)
            const retire = Effect.raceFirst(previous.awaitEnd, Effect.andThen(Effect.sleep(fadeMs), previous.stop))
            yield* Effect.forkIn(retire.pipe(Effect.ensuring(Effect.sync(() => { fading.delete(previous) }))), owner)
          } else yield* previous.stop
        }
        return next
      }))
    }))
  }
  const stop = lock.withPermit(Effect.uninterruptible(Effect.gen(function*() {
    if (current) yield* current.stop
    current = undefined
    for (const voice of fading) yield* voice.stop
    fading.clear()
  })))
  return { transition, stop }
})
