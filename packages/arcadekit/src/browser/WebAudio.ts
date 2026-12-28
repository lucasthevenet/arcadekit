/** The device of a browser, which plays what the nodes of a page say with `arcadekit/audio`. */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Asset } from "../assets/index.js"
import { compressing } from "../internal/audio/ask.js"
import { Desk, Mixer, soft } from "../internal/audio/desk.js"
import {
  AudioError, type Bus, type Clip, type Compressor, type Driver, type Level, type Look, type Master, master, restingOf, type Reverb,
  type Start, type State, type Track, type Voice
} from "../internal/audio/device.js"
import { type Faded, fader, insert, lowpass } from "../internal/audio/fader.js"

export interface Settings {
  /** Sounds at once. 32 by default. */
  readonly maxVoices?: number
  /** Whoever made a context closes it. Without one, this layer makes and closes its own. */
  readonly context?: AudioContext
  readonly latencyHint?: AudioContextLatencyCategory | number
  /** For everything that is heard, as the last thing before the speakers. */
  readonly compressor?: Compressor
  /** Whose gestures unlock the device. The document by default. */
  readonly unlockOn?: EventTarget
  /** Go on while the page is hidden. */
  readonly playHidden?: boolean
}

/** A browser takes a new rate at the start of a block of this many samples. */
const block = 128
/** A touch counts when it ends, and a mouse when it begins. */
const gestures = ["pointerdown", "pointerup", "touchend", "click", "keydown"]
/** Seconds in which a voice follows what is bound, so that no step of it is a click. */
const glide = 0.02

/** What a bus is made of: compressor, reverb, gain, and then a low-pass once it asks for one. The master and the sends come last. */
interface Strip {
  /** Where a sound goes in. */
  readonly input: AudioNode
  readonly gain: Faded<GainNode>
  readonly sends: Map<Bus, Faded<GainNode>>
  readonly echo: { readonly node: ConvolverNode; readonly impulse: Clip; state: "empty" | "loading" | "ready" } | undefined
  filter: Faded<BiquadFilterNode> | undefined
  level: Level
}

function reverberating(context: AudioContext, { impulse, wet = 1, dry = 0 }: Reverb, to: AudioNode) {
  // Otherwise the input turns mono when a sound ends, and the echo of whatever is on the right ends with it.
  const input = new GainNode(context), node = new ConvolverNode(context, { channelCount: 2, channelCountMode: "explicit" })
  input.connect(node).connect(new GainNode(context, { gain: wet })).connect(to)
  input.connect(new GainNode(context, { gain: dry })).connect(to)
  return { input, echo: { node, impulse, state: "empty" as const } }
}

/**
 * The nodes that a voice of any kind has: source, low-pass and distance once it asks for them, gain, pan, and then the bus.
 * What changes while it plays begins at `ahead`.
 */
function output(context: AudioContext, source: AudioNode, { gain, fade, at, look }: Start, bus: AudioNode, ahead: () => number) {
  const level = new GainNode(context, { gain: fade > 0 ? 0 : gain }), side = new StereoPannerNode(context, { pan: look.pan })
  const rise = fader(context, level.gain), turn = fader(context, side.pan)
  let filter: Faded<BiquadFilterNode> | undefined, way: Faded<GainNode> | undefined
  let now: Look = { near: 1, pan: look.pan, lowpass: undefined }
  source.connect(level).connect(side).connect(bus)
  if (fade > 0) rise(gain, fade * 1000, at)
  /** Without seconds it is how the sound starts. Then a new node is made so, or its first samples would be without it. */
  const show = (next: Look, seconds: number, at?: number) => {
    if (next.near !== now.near) {
      if (!way) {
        const node = new GainNode(context, { gain: seconds > 0 ? now.near : next.near })
        way = { node, fade: fader(context, node.gain) }
        insert(level, node, side)
      }
      way.fade(next.near, seconds * 1000, at)
    }
    if (next.pan !== now.pan) turn(next.pan, seconds * 1000, at)
    if (next.lowpass !== undefined && !filter) insert(source, (filter = lowpass(context, seconds > 0 ? now.lowpass : next.lowpass)).node, level)
    if (next.lowpass !== now.lowpass) filter?.fade(next.lowpass ?? Infinity, seconds * 1000, at)
    now = next
  }
  show(look, 0)
  return {
    /** Says when it is there. */
    gain: (gain: number, seconds: number) => {
      const at = ahead()
      rise(gain, seconds * 1000, at)
      return at + seconds
    },
    look: (look: Look) => show(look, glide, ahead()),
    disconnect: () => {
      source.disconnect()
      side.disconnect()
    }
  }
}

const device = (context: AudioContext, store: Asset.Store["Service"], { unlockOn = document, playHidden = false, compressor }: Settings) => Effect.gen(function*() {
  const scope = yield* Effect.scope, services = yield* Effect.context<never>()
  let unlocked = context.state === "running"
  const running = () => context.state === "running", state = (): State => running() ? "running" : unlocked ? "hidden" : "locked"

  // Buses -------------------------------------------------------------------------------------------------------------
  const strips = new Map<Bus | Master, Strip>()
  const wayOut = (bus: Bus | Master) => bus._tag === "Bus" ? strip(master).input : context.destination
  function strip(bus: Bus | Master): Strip {
    let made = strips.get(bus)
    if (!made) {
      const level = restingOf(bus), gain = new GainNode(context, { gain: level.gain })
      const { reverb = undefined, compressor: own = undefined } = bus._tag === "Bus" ? bus : { compressor }
      gain.connect(wayOut(bus))
      const { input, echo } = reverb ? reverberating(context, reverb, gain) : { input: gain, echo: undefined }
      const first = own && new DynamicsCompressorNode(context, compressing(own))
      first?.connect(input)
      made = {
        input: first ?? input, echo, gain: { node: gain, fade: fader(context, gain.gain) }, sends: new Map(), filter: undefined,
        level: { ...level, lowpass: Infinity, sends: new Map() }
      }
      strips.set(bus, made)
      show(bus, made, level, 0)
    }
    return made
  }
  /** Tell it what changed. All of a tick begin at one time, or two that follow each other would be heard as two. */
  function show(bus: Bus | Master, made: Strip, level: Level, seconds: number, at?: number) {
    const { gain, sends, level: before } = made, ms = seconds * 1000
    made.level = level
    if (level.gain !== before.gain) gain.fade(level.gain, ms, at)
    if (level.lowpass !== before.lowpass) {
      if (!made.filter) {
        const { node } = made.filter = lowpass(context)
        insert(gain.node, node, wayOut(bus))
        for (const send of sends.values()) insert(gain.node, node, send.node)
      }
      made.filter.fade(level.lowpass, ms, at)
    }
    for (const to of new Set([...before.sends.keys(), ...level.sends.keys()])) {
      const next = level.sends.get(to) ?? 0
      if (next === (before.sends.get(to) ?? 0)) continue
      let send = sends.get(to)
      if (!send) {
        const node = new GainNode(context, { gain: 0 })
        node.connect(strip(to).input)
        ;(made.filter?.node ?? gain.node).connect(node)
        sends.set(to, send = { node, fade: fader(context, node.gain) })
      }
      send.fade(next, ms, at)
    }
  }
  const told = new Set<string>()
  /** Load the echo of a bus. One that failed is tried again by the next node that uses the bus. */
  function ready(bus: Bus | Master) {
    const { echo } = strip(bus)
    if (echo?.state !== "empty") return
    const { node, impulse } = echo
    echo.state = "loading"
    const load = Effect.flatMap(store.acquire(impulse), sound => Effect.tryPromise({
      // A convolver takes one, two or four channels.
      try: async () => { node.buffer = await decoded(sound) },
      catch: cause => new AudioError({ reason: "decode", cause })
    }))
    Effect.runForkWith(services)(Effect.forkIn(Effect.matchEffect(Effect.scoped(load), {
      onSuccess: () => Effect.sync(() => { echo.state = "ready" }),
      onFailure: error => Effect.suspend(() => {
        echo.state = "empty"
        if (told.has(bus.name)) return Effect.void
        told.add(bus.name)
        return Effect.logWarning(`The bus "${bus.name}" has no echo, because ${impulse.source.url} cannot be loaded`, error)
      })
    }), scope))
  }

  // Clips -------------------------------------------------------------------------------------------------------------
  /** Decoded samples are as long there as the bytes are that they come from. */
  const samples = new WeakMap<Asset.Sound, Promise<AudioBuffer>>()
  const decoded = (sound: Asset.Sound) => {
    let result = samples.get(sound)
    if (!result) {
      // Decoding takes the bytes away, and the ones of the store may have other readers.
      result = context.decodeAudioData(Uint8Array.from(sound.bytes).buffer)
      samples.set(sound, result)
      result.catch(() => samples.delete(sound))
    }
    return result
  }
  const clip = (buffer: AudioBuffer): Track => ({
    seconds: buffer.duration,
    play: (start): Voice => {
      const { loop, rate, at, offset } = start, source = new AudioBufferSourceNode(context, { buffer, loop, playbackRate: rate })
      const { gain, look, disconnect } = output(context, source, start, strip(start.bus).input, ahead)
      source.start(at, offset)
      source.onended = disconnect
      return {
        gain, look, rate: (rate, at) => void source.playbackRate.setValueAtTime(rate, at),
        stop: seconds => {
          // While the clock stands still a fade would wait, and be heard when it goes on.
          if (!running()) {
            source.stop()
            return disconnect()
          }
          source.stop(gain(0, seconds))
        },
        // It plays its last samples and then disconnects itself.
        done: () => {}
      }
    }
  })

  // Streams -----------------------------------------------------------------------------------------------------------
  interface Played {
    /** Play when the device runs, and in a `gesture` also before it does: some browsers let an element play only from there. */
    readonly go: (gesture: boolean) => void
    readonly release: () => void
  }
  const streams = new Set<Played>()
  const stream = (url: string): Track => {
    let seconds = Infinity
    return {
      get seconds() {
        return seconds
      },
      play: (start): Voice => {
        const { loop, offset } = start, media = new globalThis.Audio()
        let end: "ended" | AudioError | undefined, ready = false
        // A browser refuses speeds beyond these.
        const rate = (rate: number) => { media.playbackRate = Math.min(16, Math.max(1 / 16, rate)) }
        const fail = (cause: unknown) => { end ??= new AudioError({ reason: "decode", cause }) }
        media.crossOrigin = "anonymous"
        media.loop = loop
        media.onloadedmetadata = () => {
          ready = true
          seconds = media.duration
          if (!loop && offset >= seconds) {
            end = "ended"
            media.pause()
          } else if (offset > 0) media.currentTime = loop && seconds < Infinity ? offset % seconds : offset
        }
        media.onended = () => { end ??= "ended" }
        media.onerror = () => fail(media.error)
        media.src = url
        // A new source sets the speed back.
        media.defaultPlaybackRate = 1
        rate(start.rate)
        const source = context.createMediaElementSource(media), { gain, look, disconnect } = output(context, source, start, strip(start.bus).input, ahead)
        const played: Played = {
          go: gesture => {
            if (end !== undefined) return
            if (running() || gesture && !document.hidden) media.play().catch((error: DOMException) => {
              // Refused without a gesture, it tries again with the next one. Paused meanwhile, it was meant to be.
              if (error.name !== "NotAllowedError" && error.name !== "AbortError") fail(error)
            })
            else media.pause()
          },
          release: () => {
            streams.delete(played)
            media.onloadedmetadata = media.onended = media.onerror = null
            media.pause()
            media.removeAttribute("src")
            media.load()
            disconnect()
          }
        }
        streams.add(played)
        played.go(false)
        return {
          gain, look, rate, done: played.release,
          stop: seconds => {
            if (!running()) return played.release()
            setTimeout(played.release, (gain(0, seconds) - context.currentTime) * 1000)
          },
          stream: { place: () => ready ? media.currentTime : offset, end: () => end }
        }
      }
    }
  }

  // The lock ----------------------------------------------------------------------------------------------------------
  /** A browser that does not allow it yet leaves this open, and the next gesture asks again. */
  const resume = () => {
    if (!running() && (playHidden || !document.hidden)) context.resume().catch(() => {})
  }
  const gesture = () => {
    resume()
    for (const { go } of streams) go(true)
  }
  const change = () => {
    if (running()) unlocked = true
    for (const { go } of streams) go(false)
  }
  const visibility = () => {
    if (playHidden) return
    if (document.hidden) context.suspend().catch(() => {})
    else resume()
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      for (const name of gestures) unlockOn.addEventListener(name, gesture, { capture: true })
      document.addEventListener("visibilitychange", visibility)
      context.addEventListener("statechange", change)
      if (document.hidden) visibility()
    }),
    () => Effect.sync(() => {
      for (const name of gestures) unlockOn.removeEventListener(name, gesture, { capture: true })
      document.removeEventListener("visibilitychange", visibility)
      context.removeEventListener("statechange", change)
      for (const { release } of streams) release()
      for (const { gain, filter } of strips.values()) (filter ?? gain).node.disconnect()
    })
  )

  // The device goes on while a tick runs, and all sounds of that tick go by one time, or they would not be in step.
  let now = context.currentTime, next = 0
  /** What the device has rendered. It is `baseLatency` ahead at once. */
  const rendered = () => context.currentTime + context.baseLatency
  // Stay beyond that, with time left for every start of a tick.
  const soon = () => {
    const { sampleRate } = context, past = rendered()
    if (next < past) next = Math.ceil((past + 0.03) * sampleRate / block) * block / sampleRate
    return next
  }
  /**
   * When what is heard already changes, in time for the sounds that start in this tick. It is never in what is rendered, or
   * the first part of a fade would be missing, and that is a click. While the clock stands still nothing is ahead of it.
   */
  const ahead = () => running() ? Math.max(soon() - soft, rendered()) : context.currentTime
  const driver: Driver = {
    state, clock: () => now, soon, ready,
    beat: () => {
      now = context.currentTime
      next = 0
    },
    level: (bus, level, seconds) => running()
      // While the clock stands still it is there at once.
      ? show(bus, strip(bus), level, Math.max(seconds, soft), ahead()) : show(bus, strip(bus), level, 0),
    load: ref => "kind" in ref ? Effect.succeed(stream(ref.url)) : Effect.flatMap(store.acquire(ref), sound => Effect.map(
      Effect.tryPromise({ try: () => decoded(sound), catch: cause => new AudioError({ reason: "decode", cause }) }), clip
    ))
  }
  return driver
})

/**
 * The device of a browser. It unlocks itself with the first gesture that the browser accepts, and stands still while the
 * page is hidden.
 *
 * @category Devices
 * @since 1.0.0-alpha.3
 */
export const layer = (settings: Settings = {}): Layer.Layer<Mixer, AudioError, Asset.Store> => Layer.effect(Mixer)(Effect.gen(function*() {
  const store = yield* Asset.Store, { latencyHint = "interactive" } = settings
  const context = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const context = settings.context ?? new AudioContext({ latencyHint })
        if (context.state === "closed") throw new Error("The AudioContext is closed already")
        return context
      },
      catch: cause => new AudioError({ reason: "unavailable", cause })
    }),
    context => settings.context || context.state === "closed" ? Effect.void : Effect.promise(() => context.close())
  )
  return new Desk(yield* device(context, store, settings), settings.maxVoices)
}))
