import { courses, type CourseId } from "../../road/courses.ts"
import { clamp, mix, smooth } from "../../road/road.ts"
import type { Blow } from "./blows.ts"
import type { Echo } from "./echoes.ts"
import { knocks, type Span } from "./falls.ts"
import {
  beside,
  calm,
  follow,
  mishap,
  passing,
  riding,
  rivalry,
  slowed,
  verge,
  walls,
  type Fall,
  type PassingCar,
  type RideSound,
  type Setting
} from "./levels.ts"
import type { Loop } from "./loops.ts"
import { places, type Ambient } from "./places.ts"
import { seams } from "./seams.ts"
import { sampleRate, type Wave } from "./synth.ts"

export type Sounds = Readonly<Record<Loop | Blow | Echo, readonly Wave[]>>
type Ridden = keyof ReturnType<typeof riding>
type Layer = Ridden | Ambient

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
  breeze: ["wind", "bandpass", 0.8, 0.4],
  moan: ["air", "bandpass", 6, 0.5],
  leaves: ["air", "bandpass", 0.4, 0.5]
}
const land: readonly Ambient[] = ["sea", "wash", "breeze", "moan", "leaves"]
const ridden = (Object.keys(layers) as Layer[]).filter((name): name is Ridden => !land.includes(name as Ambient))
/** The slide and the fall are what the player must hear. They do not step back for each other or for a car. */
const front: ReadonlySet<Layer> = new Set(["scrub", "squeal", "scrape"])
/** Wheels are heard twice where rock or trees throw their sound back. The wind in the ears is not. */
const rolling: ReadonlySet<Layer> = new Set(["wheels", "hum"])
/** How far the front axle is ahead of the rider's middle, in metres. The rear one is as far behind. */
const axle = 0.35
/** The highest frequency that is left of a ride in the background of a pause, in hertz. */
const muffled = 520

interface Fallen extends Span {
  readonly force: number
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
 * What belongs to a place on the road, such as a seam or the echo of a wall, is played here too.
 */
export function makeGraph(context: BaseAudioContext, sounds: Sounds) {
  const buffers = new Map<keyof Sounds, AudioBuffer>()
  for (const name of Object.keys(sounds) as (keyof Sounds)[]) {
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
  const veil = new BiquadFilterNode(context, { type: "lowpass", frequency: context.sampleRate / 2 })
  veil.connect(hush)
  // Only the loudest moments reach the limit. The device adds 0.6 of what it may take away, and `after` undoes that.
  const [threshold, ratio] = [-9, 14]
  const after = 10 ** ((0.6 * threshold * (1 - 1 / ratio)) / 20)
  const limit = new DynamicsCompressorNode(context, { threshold, ratio, knee: 3, attack: 0.002, release: 0.12 })
  limit.connect(gain(after, veil))
  const floor = new BiquadFilterNode(context, { type: "highpass", frequency: 45 })
  floor.connect(limit)
  const dips = gain(1, floor)
  const bed = gain(1, dips)

  // What is made on the road also goes to the echo of the place, and to the two walls beside it. The knocks of a fall
  // pass the limit by, which would take all their force.
  const [near, road, struck] = [gain(1, dips), gain(1, bed), gain(0.66, veil)]
  const made = [near, road, struck]
  const echo = gain(0, floor)
  const hall = new ConvolverNode(context)
  hall.connect(echo)
  const reflections = [-1, 1].map(side => {
    const panner = new StereoPannerNode(context, { pan: 0.75 * side })
    const level = gain(0, panner)
    const delay = new DelayNode(context, { maxDelayTime: 0.2, delayTime: 0.04 })
    panner.connect(dips)
    delay.connect(new BiquadFilterNode(context, { type: "lowpass", frequency: 3400 })).connect(level)
    for (const from of made) from.connect(delay)
    return { delay: glide(context, delay.delayTime, 0.04, 0.12), level: glide(context, level.gain, 0, 0.1) }
  })
  for (const from of made) from.connect(hall)
  let place: CourseId | undefined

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
      const output = front.has(name) ? near : rolling.has(name) ? road : bed
      return [name, loop(source, filter, q, seconds, output, i * 0.37)]
    })
  ) as Record<Layer, ReturnType<typeof loop>>

  const rivalStage = stage(road)
  const rival = {
    wheels: loop("wheels", "lowpass", 0.7, 0.06, rivalStage.panner, 1.9),
    scrub: loop("scrub", "lowpass", 0.6, 0.03, rivalStage.panner, 1.3),
    squeal: loop("squeal", "lowpass", 0.6, 0.04, rivalStage.panner, 0.7)
  }

  const vergeStage = stage(bed)
  const edge = {
    gravel: loop("gravel", "lowpass", 0.5, 0.05, vergeStage.panner),
    needles: loop("needles", "lowpass", 0.5, 0.05, vergeStage.panner)
  }

  /** Three cars are heard at once. */
  const garage = Array.from({ length: 3 }, (_, i) => {
    const { panner, pan } = stage(near)
    return {
      pan,
      engine: loop("engine", "lowpass", 0.7, 0.04, panner, i * 0.61),
      tyres: loop("tyres", "lowpass", 0.5, 0.04, panner, i * 0.83),
      wake: loop("wind", "lowpass", 0.5, 0.05, panner, i * 1.9),
      skid: loop("skid", "lowpass", 0.5, 0.05, panner, i * 0.97)
    }
  })
  let cars: readonly (PassingCar | null)[] = garage.map(() => null)

  function strike(name: Blow, level: number, rate: number, pan: number, at = 0, output: AudioNode = road) {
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
  let [before, slid, deepest, bite] = [context.currentTime, 0, 0, 0]
  /** Where the front axle was in the last picture. */
  let rolled: number | undefined
  /** The last moment that was heard of the player's fall and of the rival's, and how hard each began, 0 to 1. */
  const fell: [mine: Fallen | null, his: Fallen | null] = [null, null]
  let looked = NaN
  let bird = context.currentTime + 2.5

  function settle(course: CourseId) {
    if (course === place) return
    place = course
    looked = NaN
    const { echo: answer } = places[course]
    if (answer) hall.buffer = buffers.get(answer.of)!
    echo.gain.setTargetAtTime(answer?.gain ?? 0, context.currentTime, 0.1)
  }

  function ticks(state: RideSound) {
    const v = state.v * state.pace
    const [from, to] = [rolled ?? Infinity, state.s + axle]
    rolled = to
    // A ride that starts again jumps to its first metre.
    if (state.fallen !== null || v < 3 || to < from || to > from + 5) return
    for (const seam of seams(from, to, state.u)) {
      const level = 0.6 * Math.min(1, v / 24) * (0.6 + 0.4 * Math.random())
      const [pitch, pan] = [slowed(state.pace) * (0.92 + 0.16 * Math.random()), 0.3 * (Math.random() - 0.5)]
      const late = (seam - from) / v
      strike("seam", level, pitch, pan, late)
      // Sideways both axles arrive together.
      strike("seam", level * 0.8, pitch * 1.05, pan, late + (2 * axle * (1 - 0.85 * state.slide)) / v)
    }
  }

  function edges(state: RideSound, seconds: number) {
    const rise = Math.min(1, Math.max(0, (state.slide - slid) / Math.max(seconds, 0.004) / 7))
    bite = Math.max(rise, bite * Math.exp(-seconds / 0.13))
    deepest = Math.max(deepest, state.slide)
    if (state.slide < 0.25) {
      if (deepest > 0.5 && state.fallen === null) {
        strike("grip", 0.5 * Math.min(1, state.v / 20) * deepest, 0.82 + 0.012 * state.v, 0, 0, near)
      }
      deepest = state.slide
    }
    slid = state.slide
  }

  /** Step back for a moment so that a single sound stands out. */
  function dip(depth: number, seconds: number) {
    const now = context.currentTime
    dips.gain.cancelScheduledValues(now)
    dips.gain.setTargetAtTime(1 - depth, now, 0.015)
    dips.gain.setTargetAtTime(1, now + seconds, 0.25)
  }

  /** Somebody hits something, comes down and rolls on, `u` metres from the middle. A new ride cuts all of it short. */
  function tumble(who: 0 | 1, fall: Fall | null, u: number, { gain, pan }: { readonly gain: number; readonly pan: number }) {
    if (!fall) {
      fell[who] = null
      return
    }
    // Even a slow one is louder than the car he meets, or nobody would know what threw him.
    const last = fell[who] ?? { seconds: -1, down: -1, force: clamp(fall.speed / 30, 0, 1) }
    const { force } = last
    if (who === 0 && !fell[who]) dip(mix(0.45, 0.65, force), 0.1)
    for (const [, what, level, rate] of knocks(fall.reason, last, fall)) {
      const pitch = rate * (1.1 - 0.16 * force) * (0.96 + 0.08 * Math.random())
      const name = what !== "ground" ? what : beside(u) < 0.5 ? "road" : "soil"
      strike(name, gain * level * mix(0.7, 1, force), pitch, pan, 0, struck)
    }
    fell[who] = { seconds: fall.seconds, down: fall.down, force }
  }

  function traffic(state: RideSound | null) {
    cars = follow(cars, state?.cars ?? [])
    garage.forEach((voice, i) => {
      const car = cars[i]
      const heard = state && car && passing(state, car)
      for (const part of ["engine", "tyres", "wake", "skid"] as const) voice[part](heard ? heard[part] : null)
      if (heard) voice.pan(heard.pan)
    })
  }

  /** A wall throws back what is made in front of it, stronger the nearer and higher it is. */
  function reflect(course: CourseId, state: RideSound | null) {
    if (!state) return reflections.forEach(({ level }) => level(0))
    if (Math.abs(state.s - looked) < 1.5) return
    looked = state.s
    walls(courses[course].profile, state).forEach(({ distance, height }, i) => {
      reflections[i]!.delay((2 * distance) / 343)
      reflections[i]!.level((0.75 * smooth(1.6, 8, height)) / (1 + (distance / 7) ** 2))
    })
  }

  function call(course: CourseId, v: number) {
    const now = context.currentTime
    if (now < bird) return
    const { every, calls } = places[course].birds
    const [name, level] = calls[Math.floor(Math.random() * calls.length)]!
    const far = 0.5 + 0.5 * Math.random()
    strike(name, level * far, 0.92 + 0.16 * Math.random(), 1.5 * (Math.random() - 0.5))
    bird = now + every * (v < 6 ? 1 : 2.6) * (0.6 + 1.2 * Math.random())
  }

  return {
    /** Move everything to this moment of the ride. Without one, only the place is left. */
    ride(course: CourseId, state: RideSound | null) {
      // A browser complains about every source that starts before the player has touched the page.
      if (!playing) for (const { source, offset } of sources) source.start(0, offset)
      playing = true
      const now = context.currentTime
      const seconds = Math.min(0.1, now - before)
      before = now
      settle(course)
      const v = state ? state.v * state.pace : 0
      const { air, wind, verge: ground } = places[course]
      const around = air(now)
      for (const name of land) {
        const setting = around[name]
        own[name](setting ? { ...setting, gain: setting.gain * calm(v) } : null)
      }
      if (state) {
        edges(state, seconds)
        ticks(state)
        const { fallen, rival: remy, u } = state
        tumble(0, fallen, u, { gain: 1, pan: 0.4 * (fallen?.side ?? 0) })
        if (remy) tumble(1, remy.fallen, u + remy.side, mishap(remy))
      } else rolled = undefined
      const set = state && riding(state, { bite, time: now }, wind)
      for (const name of ridden) own[name](set && set[name])
      const other = state && rivalry(state)
      for (const part of ["wheels", "scrub", "squeal"] as const) rival[part](other && other[part])
      if (other) rivalStage.pan(other.pan)
      const brim = state && verge(state)
      for (const part of ["gravel", "needles"] as const) edge[part](part === ground ? brim : null)
      if (brim) vergeStage.pan(brim.pan)
      traffic(state)
      reflect(course, state)
      call(course, v)
      const close = Math.max(0, ...cars.map(car => (car ? 1 / (1 + (car.gap / 9) ** 2) : 0)))
      crowd(1 - 0.5 * Math.max(close, state ? state.slide * Math.min(1, state.v / 24) : 0))
    },
    dip,
    mute: (muted: boolean) => volume.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.02),
    /** Behind the menu of a pause the place goes on, as if through a door. */
    pause(paused: boolean) {
      const now = context.currentTime
      hush.gain.setTargetAtTime(paused ? 0.7 : 1, now, 0.08)
      veil.frequency.setTargetAtTime(paused ? muffled : context.sampleRate / 2, now, paused ? 0.05 : 0.2)
    },
    close() {
      if (playing) for (const { source } of sources) source.stop()
      volume.disconnect()
    }
  }
}
