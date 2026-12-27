/** The same on a real `AudioContext`. */
import type { Asset } from "arcadekit/assets"
import { type Bus, type Clip, type Levels, type Output, type Voice } from "./output.ts"

/** Follow a value without steps, however often it is given. */
const glide = (ctx: AudioContext, param: AudioParam, value: number) => param.setTargetAtTime(value, ctx.currentTime, 0.02)

/** Follow a value that changes now and then, and take this long for each change. */
function gliding(ctx: AudioContext, param: AudioParam, seconds: number, curve?: "exponential") {
  if (seconds === 0) return (value: number) => glide(ctx, param, value)
  const fade = fader(ctx, param, curve)
  let last = param.value
  return (value: number) => {
    if (value === last) return
    last = value
    fade(value, seconds)
  }
}

/** Fades one parameter from where it is at that moment. A copy of `fader` in `src/browser/WebAudio.ts`. */
function fader(ctx: AudioContext, param: AudioParam, curve: "linear" | "exponential" = "linear") {
  let from = param.value, to = from, start = 0, end = 0
  const ramp = (value: number, at: number) => curve === "linear"
    ? param.linearRampToValueAtTime(value, at) : param.exponentialRampToValueAtTime(value, at)
  return (value: number, seconds: number, now = ctx.currentTime) => {
    if (now < end) {
      const done = (now - start) / (end - start)
      from = curve === "linear" ? from + (to - from) * done : from * (to / from) ** done
      ramp(from, now)
      param.cancelScheduledValues(end)
    } else {
      from = to
      param.setValueAtTime(from, now)
    }
    to = value
    start = now
    end = now + seconds
    if (seconds === 0) param.setValueAtTime(value, now)
    else ramp(value, end)
  }
}

interface Wired {
  readonly input: AudioNode
  readonly gain: ReturnType<typeof fader>
  readonly lowpass: ReturnType<typeof fader>
  readonly output: AudioNode
  readonly sends: Map<Bus, ReturnType<typeof fader>>
}

/** Long enough that a sound which is cut does not click. */
const declick = 0.02

export function web(ctx: AudioContext): Output {
  const wired = new Map<Bus, Wired>(), decoded = new Map<Clip, AudioBuffer>(), highest = ctx.sampleRate / 2

  function wire(bus: Bus): Wired {
    const known = wired.get(bus)
    if (known) return known
    const { gain = 1, lowpass = highest, compressor } = bus.settings
    const level = ctx.createGain(), filter = ctx.createBiquadFilter()
    level.gain.value = gain
    filter.type = "lowpass"
    filter.frequency.value = Math.min(lowpass, highest)
    level.connect(filter).connect(bus.name === "master" ? ctx.destination : wire(master).input)
    let input: AudioNode = level
    if (compressor) {
      const node = ctx.createDynamicsCompressor()
      node.threshold.value = compressor.threshold ?? -24
      node.ratio.value = compressor.ratio ?? 12
      node.connect(level)
      input = node
    }
    const made: Wired = {
      input, output: filter, gain: fader(ctx, level.gain), lowpass: fader(ctx, filter.frequency, "exponential"), sends: new Map()
    }
    wired.set(bus, made)
    return made
  }

  const start: Output["start"] = ({ parts, loop, bus, fade, glide: seconds, levels, ended }, at = 0) => {
    const nodes: AudioNode[] = [], keep = <N extends AudioNode>(node: N) => { nodes.push(node); return node }
    const envelope = keep(ctx.createGain()), gate = keep(ctx.createGain()), level = keep(ctx.createGain())
    const near = keep(ctx.createGain())
    const filter = keep(ctx.createBiquadFilter()), pan = keep(ctx.createStereoPanner())
    envelope.connect(gate).connect(level).connect(near).connect(filter).connect(pan).connect(wire(bus).input)
    const from = Math.max(at, ctx.currentTime)
    envelope.gain.value = fade > 0 ? 0 : 1
    const envelop = fader(ctx, envelope.gain), hold = fader(ctx, gate.gain)
    if (fade > 0) envelop(1, fade, from)
    level.gain.value = levels.gain
    near.gain.value = levels.near
    filter.type = "lowpass"
    filter.frequency.value = Math.min(levels.lowpass, highest)
    pan.pan.value = levels.pan
    const element = typeof parts[0] === "string" ? new Audio(parts[0]) : undefined
    let paused = false, over = false, { rate } = levels
    const gains = parts.map((_, i) => {
      const gain = keep(ctx.createGain())
      gain.gain.value = levels.parts[i] ?? 1
      gain.connect(envelope)
      return gain
    })
    const sources = element ? [] : parts.map((part, i) => {
      const source = keep(ctx.createBufferSource())
      source.buffer = decoded.get(part as Clip)!
      source.loop = loop
      source.playbackRate.value = rate
      source.connect(gains[i]!)
      source.start(at)
      return source
    })
    const own = gliding(ctx, level.gain, seconds), mine = gains.map(gain => gliding(ctx, gain.gain, seconds))
    const dull = gliding(ctx, filter.frequency, seconds, "exponential")
    const speeds = sources.map(source => gliding(ctx, source.playbackRate, seconds))
    if (element) {
      element.loop = loop
      element.crossOrigin = "anonymous"
      keep(ctx.createMediaElementSource(element)).connect(gains[0]!)
      void element.play()
    }
    const close = () => {
      if (over) return
      over = true
      for (const source of sources) source.onended = null
      element?.pause()
      for (const node of nodes) node.disconnect()
    }
    const done = () => {
      if (over) return
      close()
      ended()
    }
    if (element) element.onended = done
    else sources[0]!.onended = done
    return {
      move(levels) {
        if (over) return
        own(levels.gain)
        glide(ctx, near.gain, levels.near)
        dull(Math.min(levels.lowpass, highest))
        glide(ctx, pan.pan, levels.pan)
        mine.forEach((follow, i) => follow(levels.parts[i] ?? 1))
        rate = levels.rate
        if (paused) return
        if (element) element.playbackRate = rate
        for (const follow of speeds) follow(rate)
      },
      pause(next) {
        if (over || next === paused) return
        paused = next
        const now = ctx.currentTime + 0.005
        // A source has no pause. At a speed of zero it keeps its place, and the gate hides the value it stands on.
        for (const { playbackRate } of sources) {
          playbackRate.cancelScheduledValues(0)
          playbackRate.setValueAtTime(rate, ctx.currentTime)
          playbackRate.setValueAtTime(paused ? 0 : rate, paused ? now + declick : now)
        }
        if (element) paused ? element.pause() : void element.play()
        hold(paused ? 0 : 1, declick, now)
      },
      stop(fade) {
        if (over) return
        const length = Math.max(fade, declick)
        envelop(0, length)
        for (const source of sources) source.onended = null
        setTimeout(close, length * 1000 + 50)
      }
    } satisfies Voice
  }

  return {
    running: () => ctx.state === "running",
    changed: listener => ctx.addEventListener("statechange", listener),
    // Beyond what the device renders ahead at once, on a whole sample.
    soon: () => Math.ceil((ctx.currentTime + ctx.baseLatency + 0.05) * ctx.sampleRate) / ctx.sampleRate,
    loads: true,
    ready: clip => typeof clip === "string" || decoded.has(clip),
    decode: async (sound: Asset.Sound, clip) => {
      if (!decoded.has(clip)) decoded.set(clip, await ctx.decodeAudioData(Uint8Array.from(sound.bytes).buffer))
    },
    start,
    mix(bus, { gain, lowpass, sends }, fade) {
      const one = wire(bus)
      one.gain(gain, fade)
      one.lowpass(Math.min(lowpass, highest), fade)
      // One that no mix asks for any more goes back to nothing.
      for (const [to, amount] of [...[...one.sends.keys()].filter(to => !sends.has(to)).map(to => [to, 0] as const), ...sends]) {
        let send = one.sends.get(to)
        if (!send) {
          const node = ctx.createGain()
          node.gain.value = 0
          one.output.connect(node).connect(wire(to).input)
          one.sends.set(to, send = fader(ctx, node.gain))
        }
        send(amount, fade)
      }
    }
  }
}

export const master: Bus = { name: "master", settings: {} }
export const levelsOf = (levels: Partial<Levels>): Levels =>
  ({ gain: 1, near: 1, rate: 1, lowpass: 24_000, pan: 0, parts: [], ...levels })
