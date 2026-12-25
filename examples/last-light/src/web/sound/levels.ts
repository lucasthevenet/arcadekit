import { clamp, mix, smooth } from "../../road/road.ts"
import { drawnAt } from "./loops.ts"

/** Somebody else on the road, as the player hears it. */
export interface Neighbour {
  /** Metres ahead along the road, negative behind, and metres to the right of the player. */
  readonly gap: number
  readonly side: number
  /** Metres per second. */
  readonly v: number
}

export interface PassingCar extends Neighbour {
  /** 1 drives down the road, -1 comes up. */
  readonly direction: number
}

export interface RideSound {
  /** Metres per second. After a fall it is how fast the rider slides over the road. */
  readonly v: number
  /** 0 upright to 1 folded behind the knees. */
  readonly tuck: number
  /** 0 rolling to 1 with the board across the road. */
  readonly slide: number
  /** How near the wheels are to letting go, 0 to 1. */
  readonly strain: number
  /** Seconds since the fall began, or null while riding. */
  readonly fallen: number | null
  /** 1 is real time. Everything sinks in pitch and strength when the world slows down. */
  readonly pace: number
  readonly rival: Neighbour | null
  readonly cars: readonly PassingCar[]
}

/** How one loop is played: loudness, speed and the frequency in hertz its filter is set to. */
export interface Setting {
  readonly gain: number
  readonly rate: number
  readonly tone: number
}
export interface Placed extends Setting {
  readonly pan: number
}

/** What the last pictures left behind: a slide that has just begun bites, and wheels near their limit skip. */
export interface Moment {
  readonly bite: number
  readonly time: number
}

/** Slow motion lowers every pitch, but not all the way, or nobody would know the ride again. */
export const slowed = (pace: number) => 0.45 + 0.55 * Math.sqrt(pace)

export function riding(state: RideSound, { bite, time }: Moment) {
  const { tuck, slide, strain } = state
  const v = state.v * Math.sqrt(state.pace)
  const pitch = slowed(state.pace)
  const k = clamp(v / 28, 0, 1.25)
  const upright = 1 - tuck
  const rolling = state.fallen === null ? smooth(0.2, 2, v) : 0
  const hard = clamp(v / 24, 0, 1.15)
  const across = rolling * slide ** 1.3 * hard ** 1.5
  const skipping = rolling * smooth(0.55, 1, strain) * (1 - slide) * hard * Math.max(0, Math.sin(time * 41)) ** 2
  const dragged = state.fallen === null ? 0 : clamp(v / 14, 0, 1)
  const loose = rolling * (1 - 0.5 * slide)
  return {
    wheels: { gain: loose * 0.3 * k ** 0.9, rate: pitch * (0.36 + (0.62 * v) / drawnAt), tone: 260 + 3000 * k ** 1.3 },
    hum: { gain: loose * 0.16 * k ** 0.8, rate: pitch * Math.max(0.12, v / drawnAt), tone: 500 + 1500 * k },
    hiss: { gain: loose * 0.4 * k ** 1.8, rate: pitch, tone: 3400 + 2400 * k },
    wind: {
      gain: 0.38 * k ** 2 * mix(0.42, 1, upright),
      rate: pitch * (0.78 + 0.3 * k),
      tone: 380 + 2300 * k * mix(0.75, 1, upright)
    },
    // Folded, the air runs past the helmet in a thinner and higher stream.
    rush: { gain: 0.38 * k ** 3 * mix(0.6, 1, upright), rate: pitch, tone: (520 + 520 * k) * (1 + 0.4 * tuck) },
    cloth: { gain: 0.33 * k ** 3 * mix(0.6, 1, upright), rate: pitch * (0.5 + 0.5 * k), tone: 3200 },
    scrub: {
      gain: 0.48 * across * (1 + 0.6 * bite) + 0.3 * skipping,
      rate: pitch * (0.7 + 0.36 * hard + 0.1 * bite),
      tone: 2200 + 6800 * hard
    },
    squeal: {
      gain: 0.4 * across * smooth(0.25, 0.85, slide) + rolling * 0.2 * bite * hard + 0.24 * skipping,
      rate: pitch * (0.6 + 0.4 * hard + 0.14 * bite),
      tone: 1200 + 3200 * hard
    },
    scrape: { gain: 0.52 * dragged ** 0.8, rate: pitch * (0.66 + 0.4 * dragged), tone: 700 + 3800 * dragged }
  } satisfies Record<string, Setting>
}

/** The sea breathes in long waves of uneven height. It steps back as soon as the ride itself is loud. */
export function evening(time: number, v: number) {
  const swell = (t: number) => 0.6 + 0.25 * Math.sin(t * 0.61) + 0.15 * Math.sin(t * 0.273 + 1.7)
  const calm = 1 - 0.7 * smooth(4, 20, v)
  return {
    sea: { gain: 0.15 * calm * swell(time), rate: 0.6, tone: 300 + 140 * swell(time) },
    // Foam is heard a moment after the wave has broken.
    wash: { gain: 0.11 * calm * swell(time - 1.6) ** 2, rate: 0.8, tone: 1500 },
    breeze: { gain: 0.07 * calm * (0.6 + 0.4 * Math.sin(time * 0.37 + 0.6)), rate: 0.5, tone: 620 }
  } satisfies Record<string, Setting>
}

const sound = 343

/** Where a neighbour is heard and how its pitch bends. `rate` is how fast the gap grows, in m/s. */
function heard({ gap, side }: Neighbour, rate: number) {
  const distance = Math.hypot(gap, side, 1.4)
  const closing = (-gap * rate) / distance
  return {
    distance,
    bend: sound / (sound - clamp(closing, -90, 90)),
    pan: clamp(side / (2.2 + 0.34 * Math.abs(gap)), -0.85, 0.85)
  }
}

export function rivalry(state: RideSound): Placed | null {
  const { rival } = state
  if (!rival || Math.abs(rival.gap) > 60) return null
  const v = rival.v * Math.sqrt(state.pace)
  const { bend, pan } = heard(rival, rival.v - state.v)
  const near = 1 / (1 + (rival.gap / 7) ** 2)
  // Wheels ahead throw their noise back over the rider, wheels behind are lost in the wind.
  const shade = rival.gap < 0 ? 0.7 : 1
  return {
    pan,
    gain: 0.36 * near * shade * clamp(v / 28, 0, 1.25) ** 1.1 * smooth(60, 40, Math.abs(rival.gap)),
    rate: slowed(state.pace) * bend * (0.33 + (0.57 * v) / drawnAt),
    tone: 500 + 2900 * near * shade
  }
}

export function passing(state: RideSound, car: PassingCar) {
  const growth = car.v * car.direction - state.v
  const { distance, bend, pan } = heard(car, growth)
  const slow = Math.sqrt(state.pace)
  const pitch = slowed(state.pace) * bend
  const near = 1 / (1 + (distance / 13) ** 1.7)
  const rush = clamp(Math.abs(growth) / 42, 0, 1.2)
  // The pressed air follows a car's length behind its nose.
  const wake = Math.exp(-(((car.gap + 2.5 * Math.sign(growth)) / 5) ** 2)) / (1 + (car.side / 3) ** 2)
  return {
    pan,
    engine: { gain: slow * 0.34 * near, rate: pitch * (0.62 + car.v / 34), tone: 500 + 2600 * near },
    tyres: {
      gain: slow * 0.85 * near * clamp(car.v / 16, 0.1, 1.2),
      rate: pitch * (0.7 + car.v / 55),
      tone: 700 + 5200 * near
    },
    wake: { gain: slow * 2.2 * wake * rush ** 1.5, rate: pitch, tone: 260 + 700 * rush }
  }
}

/**
 * Which car each voice plays now. A voice stays with its car, or its pitch would jump to that of another one. The rules
 * do not number the cars they tell about, so a car is known by where it must be `seconds` later.
 */
export function follow(voices: readonly (PassingCar | null)[], { v, cars }: RideSound, seconds: number) {
  const left = [...cars].sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap)).slice(0, voices.length)
  const kept = voices.map(last => {
    if (!last) return null
    const gap = last.gap + (last.v * last.direction - v) * seconds
    const at = left.findIndex(car => car.direction === last.direction && Math.abs(car.gap - gap) < 4)
    return at < 0 ? null : left.splice(at, 1)[0]!
  })
  return kept.map(car => car ?? left.shift() ?? null)
}
