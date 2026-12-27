/**
 * The device of a browser. It has what the prototype has to prove: starts, rates, filters, buses, streams and the lock.
 * Compressor and reverb are left out, because `WebAudio.ts` of today has them and they do not change.
 */
import { Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Desk, soft } from "./desk.ts"
import { AudioError, type Bus, type BusLevel, type Clip, type Driver, type Look, type Start, type State, type Stream, type Track, type Voice } from "./device.ts"
import { Mixer } from "./nodes.ts"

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
const gestures = ["pointerdown", "pointerup", "touchend", "click", "keydown"]

/** It unlocks with the first gesture that the browser accepts, and stands still while the page is hidden. */
export const layer = (settings: Settings = {}): Layer.Layer<Mixer, AudioError, Asset.Store> => Layer.effect(Mixer)(Effect.gen(function*() {
  const store = yield* Asset.Store, { playHidden = false, unlockOn = document, latencyHint = "interactive" } = settings
  const context = settings.context ?? (yield* Effect.acquireRelease(
    Effect.try({ try: () => new AudioContext({ latencyHint }), catch: cause => new AudioError({ reason: "unavailable", cause }) }),
    context => Effect.promise(() => context.close())
  ))
  /** A low-pass at half of the sample rate lets every sample through as it is. At 20 kHz it already changes them. */
  const open = context.sampleRate / 2
  let unlocked = context.state === "running"
  const wake = () => { if (playHidden || !document.hidden) void context.resume() }
  const hide = () => void (document.hidden && !playHidden ? context.suspend() : unlocked && context.resume())
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      for (const name of gestures) unlockOn.addEventListener(name, wake, true)
      document.addEventListener("visibilitychange", hide)
    }),
    () => Effect.sync(() => {
      for (const name of gestures) unlockOn.removeEventListener(name, wake, true)
      document.removeEventListener("visibilitychange", hide)
    })
  )
  const running: (() => void)[] = []
  context.addEventListener("statechange", () => {
    if (context.state !== "running") return
    unlocked = true
    for (const run of running) run()
  })
  const state = (): State => !unlocked ? "locked" : context.state === "running" ? "running" : "hidden"

  /** From the value it has now, so a change in the middle of another one is no jump. */
  const move = (param: AudioParam, value: number, seconds: number, exponential = false) => {
    const now = context.currentTime
    // Nothing is heard yet, so there is nothing to glide from.
    if (!unlocked) {
      param.cancelScheduledValues(0)
      param.value = value
      return
    }
    param.cancelAndHoldAtTime(now)
    // An event before the ramp says where it starts. Without one, it starts at the last event, which can be long ago.
    param.setValueAtTime(param.value, now)
    if (exponential) param.exponentialRampToValueAtTime(value, now + Math.max(seconds, soft))
    else param.linearRampToValueAtTime(value, now + Math.max(seconds, soft))
  }

  // Buses -------------------------------------------------------------------------------------------------------------
  interface Strip { readonly gain: GainNode; readonly filter: BiquadFilterNode; readonly sends: Map<string, GainNode> }
  const strips = new Map<string, Strip>()
  const strip = (name: string): Strip => {
    const known = strips.get(name)
    if (known) return known
    const made = { gain: context.createGain(), filter: new BiquadFilterNode(context, { type: "lowpass", frequency: open, Q: 0 }), sends: new Map() }
    strips.set(name, made)
    made.gain.connect(made.filter).connect(name === "master" ? context.destination : strip("master").gain)
    return made
  }

  // Voices ------------------------------------------------------------------------------------------------------------
  const load = (clip: Clip | Stream) => {
    if ("kind" in clip) return Effect.succeed<Track>({ url: clip.url, seconds: Infinity })
    return Effect.flatMap(store.acquire(clip), ({ bytes }) => Effect.map(Effect.tryPromise({
      // The bytes may have other readers, and decoding takes them.
      try: () => context.decodeAudioData(Uint8Array.from(bytes).buffer), catch: cause => new AudioError({ reason: "decode", cause })
    }), (source): Track => ({ url: clip.source.url, seconds: source.duration, source })))
  }
  const start = ({ track, bus, loop, offset, at, gain, rate, look, fade }: Start, ended: () => void): Voice => {
    const { currentTime } = context, filter = new BiquadFilterNode(context, { type: "lowpass", frequency: look.lowpass ?? open, Q: 0 })
    const near = new GainNode(context, { gain: look.near }), side = new StereoPannerNode(context, { pan: look.pan })
    const level = new GainNode(context, { gain: fade > 0 ? 0 : gain })
    filter.connect(near).connect(side).connect(level).connect(strip(bus.name).gain)
    if (fade > 0) level.gain.setValueAtTime(0, at).linearRampToValueAtTime(gain, at + fade)
    let over = false
    const done = () => {
      over = true
      level.disconnect()
    }
    const common = {
      look: (look: Look) => {
        move(near.gain, look.near, 0)
        move(side.pan, look.pan, 0)
        move(filter.frequency, look.lowpass ?? open, 0, true)
      },
      gain: (gain: number, seconds: number) => move(level.gain, gain, seconds)
    }
    if (!track.source) {
      const media = new Audio()
      media.crossOrigin = "anonymous"
      media.src = track.url
      media.loop = loop
      media.playbackRate = rate
      if (offset > 0) media.currentTime = offset
      const source = context.createMediaElementSource(media)
      source.connect(filter)
      media.onended = () => { done(); ended() }
      const play = () => { if (!over) void media.play().catch(() => {}) }
      if (state() === "running") play()
      else running.push(play)
      return {
        ...common, rate: rate => { media.playbackRate = rate },
        stop: seconds => {
          move(level.gain, 0, seconds)
          setTimeout(() => { media.pause(); done() }, unlocked ? seconds * 1000 : 0)
        }
      }
    }
    const source = new AudioBufferSourceNode(context, { buffer: track.source, loop, playbackRate: rate })
    source.connect(filter)
    source.start(at, offset)
    source.onended = () => {
      if (over) return
      done()
      ended()
    }
    return {
      ...common,
      rate: (rate, at) => void source.playbackRate.setValueAtTime(rate, at),
      stop: seconds => {
        over = true
        // On a clock that stands still a fade would wait for the unlock and be heard then.
        if (!unlocked || at > currentTime && context.currentTime <= currentTime) source.stop(0)
        else {
          move(level.gain, 0, seconds)
          source.stop(context.currentTime + seconds)
        }
        source.onended = done
      }
    }
  }
  const driver: Driver = {
    state, start, load, clock: () => context.currentTime, wall: () => performance.now() / 1000,
    soon: () => Math.ceil((context.currentTime + context.baseLatency + 0.03) * context.sampleRate / block) * block / context.sampleRate,
    level: ({ name }: Bus | { readonly name: "master" }, { gain, lowpass, sends }: BusLevel, seconds) => {
      const own = strip(name)
      move(own.gain.gain, gain, seconds)
      move(own.filter.frequency, lowpass ?? open, seconds, true)
      for (const [to, gain] of sends) {
        let send = own.sends.get(to.name)
        if (!send) {
          own.sends.set(to.name, send = new GainNode(context, { gain: 0 }))
          own.filter.connect(send).connect(strip(to.name).gain)
        }
        move(send.gain, gain, seconds)
      }
      for (const [to, send] of own.sends) if (![...sends.keys()].some(it => it.name === to)) move(send.gain, 0, seconds)
    },
    onRunning: run => void running.push(run)
  }
  return { desk: new Desk(driver, settings.maxVoices ?? 32) }
}))
