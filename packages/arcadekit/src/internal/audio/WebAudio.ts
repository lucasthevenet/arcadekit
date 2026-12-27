/** The device of a browser. It takes the place of `WebAudio` in `arcadekit/browser` together with `Audio.ts` beside it. */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Asset } from "../../assets/index.js"
import { Desk, Mixer } from "./desk.js"
import {
  AudioError, type Bus, type Driver, type Look, type Master, master, type Start, type State, type Track, type Voice
} from "./device.js"
import { type Faded, fader, insert, lowpass } from "./fader.js"

export interface Settings {
  /** Sounds at once. 32 by default. */
  readonly maxVoices?: number
  /** Whoever made a context closes it. Without one, this layer makes and closes its own. */
  readonly context?: AudioContext
  readonly latencyHint?: AudioContextLatencyCategory | number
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

/** The nodes that a voice of any kind has: source, low-pass and distance once it asks for them, gain, pan, and then the bus. */
function output(context: AudioContext, source: AudioNode, { gain, fade, at, look }: Start, bus: AudioNode) {
  const level = new GainNode(context, { gain: fade > 0 ? 0 : gain }), side = new StereoPannerNode(context, { pan: look.pan })
  const rise = fader(context, level.gain), turn = fader(context, side.pan)
  let filter: Faded<BiquadFilterNode> | undefined, way: Faded<GainNode> | undefined
  let now: Look = { near: 1, pan: look.pan, lowpass: undefined }
  source.connect(level).connect(side).connect(bus)
  if (fade > 0) rise(gain, fade * 1000, at)
  const show = (next: Look, seconds: number) => {
    if (next.near !== now.near) {
      if (!way) {
        const node = new GainNode(context)
        way = { node, fade: fader(context, node.gain) }
        insert(level, node, side)
      }
      way.fade(next.near, seconds * 1000)
    }
    if (next.pan !== now.pan) turn(next.pan, seconds * 1000)
    if (next.lowpass !== undefined && !filter) insert(source, (filter = lowpass(context)).node, level)
    if (next.lowpass !== now.lowpass) filter?.fade(next.lowpass ?? Infinity, seconds * 1000)
    now = next
  }
  show(look, 0)
  return {
    gain: (gain: number, seconds: number) => rise(gain, seconds * 1000),
    look: (look: Look) => show(look, glide),
    disconnect: () => {
      source.disconnect()
      side.disconnect()
    }
  }
}

const device = (context: AudioContext, store: Asset.Store["Service"], { unlockOn = document, playHidden = false }: Settings) => Effect.gen(function*() {
  let unlocked = context.state === "running"
  const running = () => context.state === "running", state = (): State => running() ? "running" : unlocked ? "hidden" : "locked"

  // Buses -------------------------------------------------------------------------------------------------------------
  const strips = new Map<Bus | Master, GainNode>()
  function strip(bus: Bus | Master): GainNode {
    let made = strips.get(bus)
    if (!made) {
      made = new GainNode(context, { gain: bus._tag === "Bus" ? bus.gain ?? 1 : 1 })
      made.connect(bus._tag === "Bus" ? strip(master) : context.destination)
      strips.set(bus, made)
    }
    return made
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
      const { gain, look, disconnect } = output(context, source, start, strip(start.bus))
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
          gain(0, seconds)
          source.stop(context.currentTime + seconds)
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
        const source = context.createMediaElementSource(media), { gain, look, disconnect } = output(context, source, start, strip(start.bus))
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
            gain(0, seconds)
            setTimeout(played.release, seconds * 1000)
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
      strips.get(master)?.disconnect()
    })
  )

  // The device goes on while a tick runs, and all sounds of that tick go by one time, or they would not be in step.
  let now = context.currentTime, next = 0
  const driver: Driver = {
    state, clock: () => now,
    beat: () => {
      now = context.currentTime
      next = 0
    },
    // The device renders `baseLatency` ahead at once. Stay beyond that, with time left for every start of a tick.
    soon: () => {
      const { currentTime, baseLatency, sampleRate } = context, rendered = currentTime + baseLatency
      if (next < rendered) next = Math.ceil((rendered + 0.03) * sampleRate / block) * block / sampleRate
      return next
    },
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
