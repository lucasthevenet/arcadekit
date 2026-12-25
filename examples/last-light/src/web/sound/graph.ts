import type { Blow } from "./blows.ts"
import {
  evening,
  follow,
  passing,
  riding,
  rivalry,
  slowed,
  type PassingCar,
  type Placed,
  type RideSound,
  type Setting
} from "./levels.ts"
import type { Loop } from "./loops.ts"
import { sampleRate, type Wave } from "./synth.ts"

export type Sounds = Readonly<Record<Loop | Blow, readonly Wave[]>>
type Layer = keyof ReturnType<typeof riding> | keyof ReturnType<typeof evening>

/** Which loop each layer plays, through which filter, and how many seconds a change takes. */
const layers: Readonly<Record<Layer, readonly [loop: Loop, filter: BiquadFilterType, q: number, seconds: number]>> = {
  wheels: ["wheels", "lowpass", 0.5, 0.06],
  hum: ["hum", "lowpass", 0.5, 0.06],
  hiss: ["air", "bandpass", 0.6, 0.06],
  wind: ["wind", "lowpass", 0.6, 0.18],
  rush: ["air", "bandpass", 0.9, 0.22],
  cloth: ["cloth", "lowpass", 0.5, 0.15],
  scrub: ["scrub", "lowpass", 0.6, 0.022],
  squeal: ["squeal", "lowpass", 0.6, 0.03],
  scrape: ["scrape", "lowpass", 0.5, 0.05],
  sea: ["air", "bandpass", 0.35, 0.4],
  wash: ["air", "bandpass", 0.5, 0.4],
  breeze: ["wind", "bandpass", 0.8, 0.4]
}

/** A parameter that glides. Changes nobody would hear are not sent to the audio thread. */
function glide(context: BaseAudioContext, param: AudioParam, start: number, seconds: number) {
  param.value = start
  let last = start
  return (value: number) => {
    if (Math.abs(value - last) <= 0.004 * Math.abs(value)) return
    last = value
    param.setTargetAtTime(value, context.currentTime, seconds)
  }
}

/**
 * The part of the sound that never stops while somebody rides. Each picture moves its loudness, speed and filters.
 * One-shots that belong to a place on the road, such as seams, are played here too.
 */
export function makeGraph(context: BaseAudioContext, sounds: Sounds) {
  const buffers = new Map<Loop | Blow, AudioBuffer>()
  for (const name of Object.keys(sounds) as (Loop | Blow)[]) {
    const waves = sounds[name]
    const buffer = context.createBuffer(waves.length, waves[0]!.length, sampleRate)
    waves.forEach((wave, channel) => buffer.copyToChannel(wave, channel))
    buffers.set(name, buffer)
  }
  const sources: { readonly source: AudioBufferSourceNode; readonly offset: number }[] = []
  let playing = false

  function gain(value: number, output: AudioNode) {
    const node = context.createGain()
    node.gain.value = value
    node.connect(output)
    return node
  }

  const volume = gain(1, context.destination)
  const hush = gain(1, volume)
  // Only the loudest moments reach the limit. The device adds 0.6 of what it may take away, and `after` undoes that.
  const [threshold, ratio] = [-9, 14]
  const after = 10 ** ((0.6 * threshold * (1 - 1 / ratio)) / 20)
  const limit = new DynamicsCompressorNode(context, { threshold, ratio, knee: 3, attack: 0.002, release: 0.12 })
  limit.connect(gain(after, hush))
  const floor = new BiquadFilterNode(context, { type: "highpass", frequency: 45 })
  floor.connect(limit)
  const dips = gain(1, floor)
  const bed = gain(1, dips)

  function loop(name: Loop, kind: BiquadFilterType, q: number, seconds: number, output: AudioNode, offset = 0) {
    const source = new AudioBufferSourceNode(context, { buffer: buffers.get(name)!, loop: true })
    const filter = new BiquadFilterNode(context, { type: kind, Q: q })
    const level = gain(0, output)
    source.connect(filter).connect(level)
    sources.push({ source, offset })
    const [loudness, rate, tone] = [
      glide(context, level.gain, 0, seconds),
      glide(context, source.playbackRate, 1, seconds),
      glide(context, filter.frequency, 800, seconds)
    ]
    return (setting: Setting | null) => {
      if (!setting || setting.gain < 0.0003) return loudness(0)
      loudness(setting.gain)
      rate(setting.rate)
      tone(setting.tone)
    }
  }

  function stage(output: AudioNode) {
    const panner = new StereoPannerNode(context)
    panner.connect(output)
    return { panner, pan: glide(context, panner.pan, 0, 0.03) }
  }

  const own = Object.fromEntries(
    (Object.keys(layers) as Layer[]).map((name, i) => {
      const [source, filter, q, seconds] = layers[name]
      // The slide and the fall are what the player must hear. They do not step back for each other or for a car.
      const front = name === "scrub" || name === "squeal" || name === "scrape"
      return [name, loop(source, filter, q, seconds, front ? dips : bed, i * 0.37)]
    })
  ) as Record<Layer, ReturnType<typeof loop>>

  const rivalStage = stage(bed)
  const rival = loop("wheels", "lowpass", 0.7, 0.06, rivalStage.panner, 1.9)

  /** Three cars are heard at once. */
  const garage = Array.from({ length: 3 }, (_, i) => {
    const { panner, pan } = stage(dips)
    return {
      pan,
      engine: loop("engine", "lowpass", 0.7, 0.04, panner, i * 0.61),
      tyres: loop("tyres", "lowpass", 0.5, 0.04, panner, i * 0.83),
      wake: loop("wind", "lowpass", 0.5, 0.05, panner, i * 1.9)
    }
  })
  let near: readonly (PassingCar | null)[] = garage.map(() => null)

  function strike(name: Blow, level: number, rate: number, pan: number, at = 0, output: AudioNode = bed) {
    const source = new AudioBufferSourceNode(context, { buffer: buffers.get(name)!, playbackRate: rate })
    const panner = new StereoPannerNode(context, { pan })
    panner.connect(output)
    const loudness = gain(level, panner)
    source.connect(loudness)
    source.onended = () => {
      for (const node of [source, loudness, panner]) node.disconnect()
    }
    source.start(context.currentTime + at)
  }

  const crowd = glide(context, bed.gain, 1, 0.09)
  let [before, slid, deepest, bite, metres, seam] = [context.currentTime, 0, 0, 0, 0, 12]
  let bird = context.currentTime + 2.5

  function seams(state: RideSound, seconds: number) {
    const v = state.v * state.pace
    if (state.fallen !== null || v < 3) return
    metres += v * seconds
    if (metres < seam) return
    metres = 0
    seam = 8 + 19 * Math.random()
    const level = 0.55 * Math.min(1, v / 24) * (0.55 + 0.45 * Math.random())
    const [pitch, pan] = [slowed(state.pace) * (0.92 + 0.16 * Math.random()), 0.3 * (Math.random() - 0.5)]
    strike("seam", level, pitch, pan)
    // The second axle follows 70 cm behind, and sideways both arrive together.
    strike("seam", level * 0.8, pitch * 1.05, pan, (0.7 * (1 - 0.85 * state.slide)) / v)
  }

  function edges(state: RideSound, seconds: number) {
    const rise = Math.min(1, Math.max(0, (state.slide - slid) / Math.max(seconds, 0.004) / 7))
    bite = Math.max(rise, bite * Math.exp(-seconds / 0.13))
    deepest = Math.max(deepest, state.slide)
    if (state.slide < 0.25) {
      if (deepest > 0.5 && state.fallen === null) {
        strike("grip", 0.5 * Math.min(1, state.v / 20) * deepest, 0.82 + 0.012 * state.v, 0, 0, dips)
      }
      deepest = state.slide
    }
    slid = state.slide
  }

  function traffic(state: RideSound | null, seconds: number) {
    near = state ? follow(near, state, seconds * state.pace) : near.map(() => null)
    garage.forEach((voice, i) => {
      const car = near[i]
      const heard = state && car && passing(state, car)
      for (const part of ["engine", "tyres", "wake"] as const) voice[part](heard ? heard[part] : null)
      if (heard) voice.pan(heard.pan)
    })
  }

  function birds(v: number) {
    const now = context.currentTime
    if (now < bird) return
    const calm = v < 6
    const far = 0.5 + 0.5 * Math.random()
    if (Math.random() < 0.5) strike("gull", 0.05 * far, 0.9 + 0.2 * Math.random(), 1.4 * (Math.random() - 0.5))
    else strike("song", 0.022 * far, 0.92 + 0.16 * Math.random(), 1.6 * (Math.random() - 0.5))
    bird = now + (calm ? 5 : 13) + 9 * Math.random()
  }

  return {
    /** Move everything to this moment of the ride. Without one, only the evening is left. */
    ride(state: RideSound | null) {
      // A browser complains about every source that starts before the player has touched the page.
      if (!playing) for (const { source, offset } of sources) source.start(0, offset)
      playing = true
      const now = context.currentTime
      const seconds = Math.min(0.1, now - before)
      before = now
      if (state) {
        edges(state, seconds)
        seams(state, seconds)
        for (const [name, setting] of Object.entries(riding(state, { bite, time: now }))) own[name as Layer](setting)
      } else for (const name of Object.keys(layers) as Layer[]) own[name](null)
      const v = state ? state.v * state.pace : 0
      for (const [name, setting] of Object.entries(evening(now, v))) own[name as Layer](setting)
      const other: Placed | null = state && rivalry(state)
      rival(other)
      if (other) rivalStage.pan(other.pan)
      traffic(state, seconds)
      birds(v)
      const beside = Math.max(0, ...near.map(car => (car ? 1 / (1 + (car.gap / 9) ** 2) : 0)))
      crowd(1 - 0.5 * Math.max(beside, state ? state.slide * Math.min(1, state.v / 24) : 0))
    },
    /** Step back for a moment so that a single sound stands out. */
    dip(depth: number, seconds: number) {
      const now = context.currentTime
      dips.gain.cancelScheduledValues(now)
      dips.gain.setTargetAtTime(1 - depth, now, 0.015)
      dips.gain.setTargetAtTime(1, now + seconds, 0.25)
    },
    mute: (muted: boolean) => volume.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.02),
    pause: (paused: boolean) => hush.gain.setTargetAtTime(paused ? 0 : 1, context.currentTime, paused ? 0.03 : 0.1),
    close() {
      if (playing) for (const { source } of sources) source.stop()
      volume.disconnect()
    }
  }
}
