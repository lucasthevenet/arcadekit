import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Audio } from "../audio/index.js"
import type { Asset } from "../assets/index.js"

export interface Settings extends Audio.Settings {
  /** The host closes a supplied context. Otherwise this layer owns it. */
  readonly context?: AudioContext
  readonly latencyHint?: AudioContextLatencyCategory | number
}

/** Fades one parameter, each time from where it is at that moment. */
function fader(ctx: AudioContext, param: AudioParam) {
  // Remember the last fade, because `param.value` lags behind changes the device has not rendered yet.
  let from = param.value
  let to = from
  let start = 0
  let end = 0
  return (value: number, ms: number) => {
    const now = ctx.currentTime
    if (now < end) {
      from += (to - from) * (now - start) / (end - start)
      // End the running fade here with a ramp. After a set, Chromium can play the fade's first value for one sample.
      param.linearRampToValueAtTime(from, now)
      param.cancelScheduledValues(end)
    } else {
      from = to
      // A ramp counts from the event before it. Without one at this moment that is the last change, and the ramp jumps.
      param.setValueAtTime(from, now)
    }
    to = value
    start = now
    end = now + ms / 1000
    if (ms === 0) param.setValueAtTime(value, now)
    else param.linearRampToValueAtTime(value, end)
  }
}

function move(ctx: AudioContext, node: AudioListener | PannerNode, point: Audio.Position) {
  const { x, y, z = 0 } = point
  if (!node.positionX) return node.setPosition(x, y, z)
  node.positionX.setValueAtTime(x, ctx.currentTime)
  node.positionY.setValueAtTime(y, ctx.currentTime)
  node.positionZ.setValueAtTime(z, ctx.currentTime)
}

const deviceError = (cause: unknown) => new Audio.AudioError({ reason: "device", cause })
const playbackError = (cause: unknown) => new Audio.AudioError({ reason: "play", cause })

function device(ctx: AudioContext) {
  const buses = new Map<string, { readonly node: GainNode; readonly fade: ReturnType<typeof fader> }>()
  // Retain decoded samples only while the corresponding cache value is reachable.
  const samples = new WeakMap<Asset.Sound, Promise<AudioBuffer>>()

  function bus(name: string) {
    let item = buses.get(name)
    if (!item) {
      const node = ctx.createGain()
      node.connect(name === "master" ? ctx.destination : bus("master").node)
      item = { node, fade: fader(ctx, node.gain) }
      buses.set(name, item)
    }
    return item
  }
  function decode(data: Asset.Sound) {
    return Effect.tryPromise({
      try: () => {
        let result = samples.get(data)
        if (!result) {
          // decodeAudioData detaches its input. The store's bytes may have other readers.
          result = ctx.decodeAudioData(Uint8Array.from(data.bytes).buffer)
          samples.set(data, result)
          result.catch(() => { samples.delete(data) })
        }
        return result
      },
      catch: cause => new Audio.AudioError({ reason: "decode", cause })
    })
  }

  const driver: Audio.Driver = {
    state: () => ctx.state,
    nextStart: () => {
      // The device renders `baseLatency` ahead at once. Stay beyond that, with time left for every call of `start`.
      const time = ctx.currentTime + ctx.baseLatency + 0.05
      // A start between two samples would make the browser interpolate the whole sound.
      return Math.ceil(time * ctx.sampleRate) / ctx.sampleRate
    },
    unlock: Effect.tryPromise({ try: () => ctx.resume(), catch: deviceError }),
    suspend: Effect.tryPromise({ try: () => ctx.suspend(), catch: deviceError }),
    listener: position => move(ctx, ctx.listener, position),
    gain: (name, value, ms) => bus(name).fade(value, ms),
    prepare: data => Effect.asVoid(decode(data)),
    channel: (media, options) => Effect.gen(function*() {
      const buffer = media.kind === "sound" ? yield* decode(media) : undefined
      const owner = yield* Effect.scope
      const nodes: AudioNode[] = []
      let sample: AudioBufferSourceNode | undefined
      let element: HTMLAudioElement | undefined
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        if (sample) {
          sample.onended = null
          try { sample.stop() } catch { /* The source may never have started. */ }
        }
        if (element) {
          element.onended = null
          element.onerror = null
          element.pause()
          element.removeAttribute("src")
          element.load()
        }
        for (const node of nodes) node.disconnect()
      }))

      return yield* Effect.try({
        try: (): Audio.Channel => {
          if (owner.state._tag === "Closed") throw new Error("Voice closed during decode")
          const gain = ctx.createGain()
          const pan = ctx.createStereoPanner()
          nodes.push(gain, pan)
          gain.gain.value = options.gain
          pan.pan.value = options.pan
          gain.connect(pan)
          const output = bus(options.bus).node
          pan.connect(output)
          let panner: PannerNode | undefined
          const spatial = (position: Audio.Position) => {
            if (!panner) {
              panner = ctx.createPanner()
              nodes.push(panner)
              pan.disconnect()
              pan.connect(panner)
              panner.connect(output)
            }
            move(ctx, panner, position)
          }
          if (options.position) spatial(options.position)
          const controls: Audio.Controls = {
            gain: fader(ctx, gain.gain),
            pan: value => { pan.pan.value = value },
            spatial
          }
          if (buffer) {
            const source = sample = ctx.createBufferSource()
            nodes.push(source)
            source.buffer = buffer
            source.loop = options.loop
            source.playbackRate.value = options.rate
            source.connect(gain)
            return {
              ...controls,
              start: (ended, at) => Effect.try({
                try: () => {
                  source.onended = ended
                  source.start(at)
                },
                catch: playbackError
              })
            }
          }

          const audio = element = new globalThis.Audio()
          audio.crossOrigin = "anonymous"
          audio.preload = "none"
          audio.loop = options.loop
          audio.playbackRate = options.rate
          audio.src = media.url
          const source = ctx.createMediaElementSource(audio)
          nodes.push(source)
          source.connect(gain)
          return {
            ...controls,
            start: ended => Effect.tryPromise({
              try: async () => {
                audio.onended = ended
                await audio.play()
                if (owner.state._tag !== "Closed") audio.onerror = ended
              },
              catch: playbackError
            })
          }
        },
        catch: playbackError
      })
    })
  }
  return {
    driver,
    disconnect: () => {
      for (const { node } of buses.values()) node.disconnect()
      buses.clear()
    }
  }
}

export function make(settings: Settings = {}) {
  return Effect.gen(function*() {
    const ctx = yield* Effect.acquireRelease(
      Effect.try({
        try: () => {
          const context = settings.context ?? new AudioContext({ latencyHint: settings.latencyHint ?? "interactive" })
          if (context.state === "closed") throw new Error("AudioContext already closed")
          return context
        },
        catch: cause => new Audio.AudioError({ reason: "unavailable", cause })
      }),
      context => settings.context || context.state === "closed"
        ? Effect.void
        : Effect.promise(() => context.close())
    )
    const { driver, disconnect } = device(ctx)
    yield* Effect.addFinalizer(() => Effect.sync(disconnect))
    return yield* Audio.make(driver, settings)
  })
}

export const layer = (settings?: Settings) => Layer.effect(Audio.Mixer, make(settings))

/**
 * Resume the device inside the player's first gesture and learn when that worked.
 *
 * A browser keeps a new device suspended until the player acts, and only some gestures count. Every pointer press, key
 * press and click on `target` therefore tries again, inside the event callback, until one attempt succeeds. A failed
 * attempt goes to `onError` and the next gesture tries again.
 *
 * This installs the listeners and yields a second effect, which waits for the attempt that succeeds. When the device
 * already runs, that effect is complete from the start and no listeners are installed.
 *
 * Closing this scope removes the listeners. If it closes before an attempt succeeds, the second effect never completes,
 * so fork whatever waits for it in the same scope.
 *
 * @category Lifetime
 * @since 1.0.0-alpha.3
 */
export function unlockOn(
  target: EventTarget,
  onError?: (error: Audio.AudioError) => void
): Effect.Effect<Effect.Effect<void>, never, Audio.Mixer | Scope.Scope> {
  return Effect.gen(function*() {
    const mixer = yield* Audio.Mixer
    if ((yield* mixer.stats).state === "running") return Effect.void
    const scope = yield* Effect.scope
    const ready = yield* Deferred.make<void>()
    const events = ["pointerdown", "keydown", "click"]
    // An object, because the EventTarget of Node ignores a boolean when it removes a listener.
    const options = { capture: true }
    const remove = () => {
      for (const name of events) target.removeEventListener(name, resume, options)
    }
    // An attempt made without user activation can stay pending forever, so it must not hold back the next gesture.
    function resume() {
      const task = Effect.matchEffect(mixer.unlock, {
        onSuccess: () => Effect.andThen(Effect.sync(remove), Deferred.succeed(ready, undefined)),
        onFailure: error => Effect.sync(() => onError?.(error))
      })
      Effect.runSync(Effect.forkIn(task, scope, { startImmediately: true }))
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        for (const name of events) target.addEventListener(name, resume, options)
      }),
      () => Effect.sync(remove)
    )
    return Deferred.await(ready)
  })
}

/**
 * Stop the device while the page is hidden and resume it when the page comes back.
 *
 * A browser throttles a hidden tab, so a game that keeps playing in the background both wastes the device and
 * arrives out of step when the player returns. This holds for this scope and leaves the mixer's own gains alone, so
 * music and ducking are exactly as the player left them.
 *
 * @category Lifetime
 * @since 1.0.0-alpha.3
 */
export function pauseWhileHidden(
  doc: Document = document,
  onError?: (error: Audio.AudioError) => void
): Effect.Effect<void, never, Audio.Mixer | Scope.Scope> {
  return Effect.gen(function*() {
    const mixer = yield* Audio.Mixer
    const scope = yield* Effect.scope
    // Only a device this hook suspended is resumed: a page the player never unlocked stays silent until they act.
    let ours = false
    const change = () => {
      const task = doc.hidden
        ? Effect.flatMap(mixer.stats, ({ state }) =>
          state === "running" ? Effect.andThen(mixer.suspend, Effect.sync(() => { ours = true })) : Effect.void)
        : ours
        ? Effect.andThen(mixer.unlock, Effect.sync(() => { ours = false }))
        : Effect.void
      Effect.runSync(Effect.forkIn(
        Effect.catch(task, error => Effect.sync(() => onError?.(error))), scope, { startImmediately: true }
      ))
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => doc.addEventListener("visibilitychange", change)),
      () => Effect.sync(() => doc.removeEventListener("visibilitychange", change))
    )
  })
}
