import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import * as Policy from "../Policy.js"
import type * as Scene from "../Scene.js"
import type { Asset } from "../assets/index.js"
import type { AudioError, Clip, Options, Position, Service, Voice } from "./driver.js"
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
export const stream = (url: string, options?: Options) => Effect.flatMap(Mixer, mixer => mixer.stream(url, options))

export function bus(name: string) {
  return {
    gain: (gain: number) => Effect.flatMap(Mixer, mixer => mixer.fade(name, gain, 0)),
    fade: (gain: number, ms: number) => Effect.flatMap(Mixer, mixer => mixer.fade(name, gain, ms)),
    mute: (muted: boolean) => Effect.flatMap(Mixer, mixer => mixer.mute(name, muted))
  }
}

/** Hold an attenuation for this scope. The strongest active duck wins. */
export const duck = (name: string, factor: number, ms = 0) =>
  Effect.flatMap(Mixer, mixer => mixer.duck(name, factor, ms))

export const snapshot = (levels: Readonly<Record<string, number>>, ms = 0) =>
  Effect.flatMap(Mixer, mixer => Effect.forEach(Object.entries(levels),
    ([name, gain]) => mixer.fade(name, gain, ms), { discard: true }))

export interface Cue extends Options {
  readonly clip: Clip
  readonly delivery?: "confirmed"
  readonly onError?: (error: AudioError | Asset.LoadError) => void
}

/**
 * One sound, started and forgotten: the cue a scene on the kernel hands to `$.run`.
 *
 * A handler cannot await a device, so this never fails and never returns a message. The voice is released when it
 * ends, and a sound outlives the scene that started it, as the last shot of a level that just ended should.
 *
 * A local scene that cues from `on` sounds a confirmed event exactly once: the kernel delivers an event only on the
 * tick a session confirms, so a prediction that is rolled back never reaches a cue at all. A cue from `press` or
 * `step` sounds what this machine believes right now, which is what a local sound is for.
 *
 * @example
 * ```ts
 * import { Audio } from "arcadekit/audio"
 *
 * declare const ping: Audio.Clip
 * // on: { "LumenCourt.Scored": $ => $.run(Audio.cue(ping, { bus: "sfx" })) }
 * const sound = Audio.cue(ping, { bus: "sfx" })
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

/** Install with Scene.withPolicy. Cues may outlive the scene, but never their match. */
export function on<D extends Scene.Spec, F extends Scene.Events<D>>(
  scene: Scene.Scene<D>, event: F, cue: Cue
) {
  if (cue.delivery !== undefined && cue.delivery !== "confirmed") throw new TypeError("Expected confirmed audio")
  const last = new WeakMap<Scope.Scope, Policy.Confirmation>()
  return Policy.on(scene, event).make(({ confirmation }) => Effect.gen(function*() {
    // Confirmations arrive in order on a single worker with its own lifetime per match.
    const owner = yield* Effect.scope
    const prior = last.get(owner)
    if (prior && (confirmation.tick < prior.tick ||
        (confirmation.tick === prior.tick && confirmation.index <= prior.index))) return
    last.set(owner, confirmation)
    const sound = Effect.scoped(Effect.flatMap(play(cue.clip, cue), voice => voice.awaitEnd))
    // A slow or unavailable device must never stall score submission or fail the simulation.
    yield* Effect.forkIn(sound.pipe(Effect.catch(error =>
      cue.onError ? Effect.sync(() => cue.onError!(error)) : Effect.logWarning(error))), owner)
  }))
}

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
