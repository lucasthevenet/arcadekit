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
function fader(ctx: AudioContext, param: AudioParam, curve: "linear" | "exponential" = "linear") {
  // Remember the last fade, because `param.value` lags behind changes the device has not rendered yet.
  let from = param.value
  let to = from
  let start = 0
  let end = 0
  const ramp = (value: number, at: number) => curve === "linear"
    ? param.linearRampToValueAtTime(value, at)
    : param.exponentialRampToValueAtTime(value, at)
  return (value: number, ms: number) => {
    const now = ctx.currentTime
    if (now < end) {
      const done = (now - start) / (end - start)
      from = curve === "linear" ? from + (to - from) * done : from * (to / from) ** done
      // End the running fade here with a ramp. After a set, Chromium can play the fade's first value for one sample.
      ramp(from, now)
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
    else ramp(value, end)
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

interface Faded<T extends AudioNode> {
  readonly node: T
  readonly fade: ReturnType<typeof fader>
}

/**
 * Puts a node between two others while they play. The old path goes last, because a source that leads nowhere stands
 * still, and a loop would stay behind the others from then on.
 */
function insert(from: AudioNode, node: AudioNode, to: AudioNode) {
  node.connect(to)
  from.connect(node)
  from.disconnect(to)
}

/** Open at first. At half the sample rate it changes nothing, so it can join a sound that is playing. */
function lowpass(ctx: AudioContext) {
  const node = ctx.createBiquadFilter()
  const highest = ctx.sampleRate / 2
  node.type = "lowpass"
  node.frequency.value = highest
  // The ear hears pitch by ratio. A linear ramp would do all of the muffling in its last moments.
  const fade = fader(ctx, node.frequency, "exponential")
  return { node, fade: (frequency: number, ms: number) => fade(Math.min(frequency, highest), ms) }
}

/** input (compressor, reverb) -> gain -> low-pass filter -> master and sends. Without effects all of it is `gain`. */
interface Bus {
  readonly gain: Faded<GainNode>
  readonly sends: Map<string, Faded<GainNode>>
  input: AudioNode
  output: AudioNode
  convolver?: ConvolverNode
  filter?: Faded<BiquadFilterNode>
}

function device(ctx: AudioContext) {
  const buses = new Map<string, Bus>()
  // Retain decoded samples only while the corresponding cache value is reachable.
  const samples = new WeakMap<Asset.Sound, Promise<AudioBuffer>>()

  const parent = (name: string) => name === "master" ? ctx.destination : bus("master").input
  function bus(name: string): Bus {
    let item = buses.get(name)
    if (!item) {
      const node = ctx.createGain()
      node.connect(parent(name))
      item = { gain: { node, fade: fader(ctx, node.gain) }, sends: new Map(), input: node, output: node }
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
    gain: (name, value, ms) => bus(name).gain.fade(value, ms),
    effects: (name, { compressor, reverb }) => {
      const item = bus(name)
      if (reverb) {
        const entry = ctx.createGain()
        const convolver = ctx.createConvolver()
        // Otherwise the input turns mono when a sound ends, and the echo of whatever is on the right ends with it.
        convolver.channelCount = 2
        convolver.channelCountMode = "explicit"
        const wet = ctx.createGain()
        const dry = ctx.createGain()
        wet.gain.value = reverb.wet
        dry.gain.value = reverb.dry
        entry.connect(convolver).connect(wet).connect(item.gain.node)
        entry.connect(dry).connect(item.gain.node)
        item.convolver = convolver
        item.input = entry
      }
      if (compressor) {
        const node = ctx.createDynamicsCompressor()
        node.threshold.value = compressor.threshold
        node.knee.value = compressor.knee
        node.ratio.value = compressor.ratio
        node.attack.value = compressor.attackMs / 1000
        node.release.value = compressor.releaseMs / 1000
        node.connect(item.input)
        item.input = node
      }
    },
    lowpass: (name, frequency, ms) => {
      const item = bus(name)
      let { filter } = item
      if (!filter) {
        item.filter = filter = lowpass(ctx)
        const { node } = filter
        insert(item.gain.node, node, parent(name))
        for (const send of item.sends.values()) insert(item.gain.node, node, send.node)
        item.output = node
      }
      filter.fade(frequency, ms)
    },
    send: (name, to, value, ms) => {
      const item = bus(name)
      let send = item.sends.get(to)
      if (!send) {
        const node = ctx.createGain()
        node.gain.value = 0
        node.connect(bus(to).input)
        item.output.connect(node)
        send = { node, fade: fader(ctx, node.gain) }
        item.sends.set(to, send)
      }
      send.fade(value, ms)
    },
    impulse: (name, data) => Effect.flatMap(decode(data), buffer => Effect.try({
      try: () => {
        const { convolver } = bus(name)
        if (convolver && !convolver.buffer) convolver.buffer = buffer
      },
      // A convolver takes one, two or four channels.
      catch: cause => new Audio.AudioError({ reason: "decode", cause })
    })),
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
          const output = bus(options.bus).input
          pan.connect(output)
          let panner: PannerNode | undefined
          const spatial = (position: Audio.Position) => {
            if (!panner) {
              panner = ctx.createPanner()
              nodes.push(panner)
              insert(pan, panner, output)
            }
            move(ctx, panner, position)
          }
          if (options.position) spatial(options.position)
          /** What a sound and a stream have in common once there is a source. */
          const controls = (source: AudioNode): Omit<Audio.Controls, "rate"> => {
            nodes.push(source)
            source.connect(gain)
            let filter: Faded<BiquadFilterNode> | undefined
            const muffle = (frequency: number, ms: number) => {
              if (!filter) {
                filter = lowpass(ctx)
                nodes.push(filter.node)
                insert(source, filter.node, gain)
              }
              filter.fade(frequency, ms)
            }
            if (options.lowpass !== undefined) muffle(options.lowpass, 0)
            return { gain: fader(ctx, gain.gain), lowpass: muffle, pan: value => { pan.pan.value = value }, spatial }
          }
          if (buffer) {
            const source = sample = ctx.createBufferSource()
            source.buffer = buffer
            source.loop = options.loop
            source.playbackRate.value = options.rate
            return {
              ...controls(source),
              rate: fader(ctx, source.playbackRate, "exponential"),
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
          audio.src = media.url
          // An element cannot glide, and browsers refuse speeds beyond these. A new source sets the speed back to 1.
          const rate = (value: number) => { audio.playbackRate = Math.min(16, Math.max(1 / 16, value)) }
          rate(options.rate)
          return {
            ...controls(ctx.createMediaElementSource(audio)),
            rate,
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
      for (const { output } of buses.values()) output.disconnect()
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
