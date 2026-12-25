import type { Reason } from "../../game/game.ts"
import { clamp, halfWidth, mix, smooth } from "../../road/road.ts"
import type { Span } from "./falls.ts"
import { drawnAt } from "./loops.ts"
import type { Place } from "./places.ts"

/** Somebody else on the road, as the player hears it. */
export interface Neighbour {
  /** Metres ahead along the road, negative behind, and metres to the right of the player. */
  readonly gap: number
  readonly side: number
  /** Metres per second. */
  readonly v: number
}

export interface Rival extends Neighbour {
  /** How far his board is across the road, 0 to 1. */
  readonly slide: number
  readonly fallen: Fall | null
}

export interface PassingCar extends Neighbour {
  /** No other car of the same ride has it. */
  readonly id: number
  /** 1 drives down the road, -1 comes up. */
  readonly direction: number
  /** How hard it brakes, in m/s². */
  readonly brake: number
}

/** A fall, from its first moment until the rider rides again. */
export interface Fall extends Span {
  readonly reason: Reason
  /** How fast he met the car that threw him, in m/s. Without one it is how fast he goes, and counts at the start. */
  readonly speed: number
  /** The side the car was on: -1 left, 1 right, 0 before him. */
  readonly side: number
}

export interface RideSound {
  /** Metres along the road and to the right of its middle. */
  readonly s: number
  readonly u: number
  /** Metres per second. After a fall it is how fast the rider slides over the road. */
  readonly v: number
  /** 0 upright to 1 folded behind the knees. */
  readonly tuck: number
  /** 0 rolling to 1 with the board across the road. */
  readonly slide: number
  /** How near the wheels are to letting go, 0 to 1. */
  readonly strain: number
  readonly fallen: Fall | null
  /** 1 is real time. Everything sinks in pitch and strength when the world slows down. */
  readonly pace: number
  readonly rival: Rival | null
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

/** Beside the road the ground is soft: from 0 on the asphalt to 1 off it. */
export const beside = (u: number) => smooth(halfWidth, halfWidth + 0.4, Math.abs(u))

export function riding(state: RideSound, { bite, time }: Moment, wind: Place["wind"]) {
  const { tuck, slide, strain } = state
  const v = state.v * Math.sqrt(state.pace)
  const pitch = slowed(state.pace)
  const k = clamp(v / 28, 0, 1.25)
  const upright = 1 - tuck
  const rolling = state.fallen === null ? smooth(0.2, 2, v) : 0
  const hard = clamp(v / 24, 0, 1.15)
  const across = rolling * slide ** 1.3 * hard ** 1.5
  const skipping = rolling * smooth(0.55, 1, strain) * (1 - slide) * hard * Math.max(0, Math.sin(time * 41)) ** 2
  // In the air and on a bonnet he does not scrape.
  const dragged = state.fallen ? smooth(0, 0.15, state.fallen.down) * clamp(v / 14, 0, 1) : 0
  const softness = beside(state.u)
  const loose = rolling * (1 - 0.5 * slide)
  return {
    wheels: { gain: loose * 0.3 * k ** 0.9, rate: pitch * (0.36 + (0.62 * v) / drawnAt), tone: 260 + 3000 * k ** 1.3 },
    hum: { gain: loose * 0.16 * k ** 0.8, rate: pitch * Math.max(0.12, v / drawnAt), tone: 500 + 1500 * k },
    hiss: { gain: loose * 0.4 * k ** 1.8, rate: pitch, tone: 3400 + 2400 * k },
    wind: {
      gain: wind.gain * 0.38 * k ** 2 * mix(0.42, 1, upright),
      rate: pitch * (0.78 + 0.3 * k),
      tone: wind.tone * (380 + 2300 * k * mix(0.75, 1, upright))
    },
    // Folded, the air runs past the helmet in a thinner and higher stream.
    rush: {
      gain: wind.gain * 0.38 * k ** 3 * mix(0.6, 1, upright),
      rate: pitch,
      tone: wind.tone * (520 + 520 * k) * (1 + 0.4 * tuck)
    },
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
    scrape: {
      gain: 0.52 * dragged ** 0.8 * mix(1, 0.7, softness),
      rate: pitch * (0.66 + 0.4 * dragged),
      tone: (700 + 3800 * dragged) * mix(1, 0.35, softness)
    }
  } satisfies Record<string, Setting>
}

/** How much of the land is heard. It steps back as soon as the ride itself is loud. */
export const calm = (v: number) => 1 - 0.7 * smooth(4, 20, v)

/** What lies at the edge of the asphalt is heard before the wheels leave it, from the side it is on. */
export function verge(state: RideSound): Placed {
  const v = state.v * Math.sqrt(state.pace)
  const hard = clamp(v / 24, 0, 1.15)
  const near = smooth(2.3, 3.7, Math.abs(state.u))
  return {
    pan: 0.5 * Math.sign(state.u),
    gain: 0.42 * near * hard * (1 + 0.5 * state.slide),
    rate: slowed(state.pace) * (0.62 + 0.42 * hard),
    tone: 1500 + 5200 * hard
  }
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

/** The rival's wheels, and his slides, which carry further. */
export function rivalry(state: RideSound) {
  const { rival } = state
  if (!rival || rival.fallen || Math.abs(rival.gap) > 90) return null
  const v = rival.v * Math.sqrt(state.pace)
  const { bend, pan } = heard(rival, rival.v - state.v)
  const pitch = slowed(state.pace) * bend
  const near = 1 / (1 + (rival.gap / 7) ** 2)
  const within = smooth(90, 60, Math.abs(rival.gap))
  // Wheels ahead throw their noise back over the rider, wheels behind are lost in the wind.
  const shade = rival.gap < 0 ? 0.7 : 1
  const hard = clamp(v / 24, 0, 1.15)
  const across = (shade * within * rival.slide ** 1.3 * hard ** 1.5) / (1 + (rival.gap / 18) ** 2)
  return {
    pan,
    wheels: {
      gain: 0.36 * near * shade * within * clamp(v / 28, 0, 1.25) ** 1.1 * (1 - 0.5 * rival.slide),
      rate: pitch * (0.33 + (0.57 * v) / drawnAt),
      tone: 500 + 2900 * near * shade
    },
    scrub: { gain: 0.4 * across, rate: pitch * (0.66 + 0.36 * hard), tone: 1400 + 5200 * near * hard },
    squeal: { gain: 0.32 * across, rate: pitch * (0.56 + 0.4 * hard), tone: 1100 + 2200 * near * hard }
  }
}

/** How loud the fall of the rival is, and from where it comes. */
export function mishap(rival: Rival) {
  const { distance, pan } = heard(rival, 0)
  return { gain: 0.8 / (1 + (distance / 12) ** 2), pan }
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
    wake: { gain: slow * 2.2 * wake * rush ** 1.5, rate: pitch, tone: 260 + 700 * rush },
    // Its wheels lock only when it brakes as hard as it can, and cry until it stands.
    skid: {
      gain: slow * 0.5 * near * smooth(6, 8.6, car.brake) * smooth(0.3, 3, car.v),
      rate: pitch * (0.8 + car.v / 70),
      tone: 900 + 4200 * near
    }
  }
}

/** Which car each voice plays now. A voice stays with its car, or its pitch would jump to that of another one. */
export function follow(voices: readonly (PassingCar | null)[], cars: readonly PassingCar[]) {
  const near = [...cars].sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap)).slice(0, voices.length)
  const kept = voices.map(last => {
    const at = near.findIndex(car => car.id === last?.id)
    return at < 0 ? null : near.splice(at, 1)[0]!
  })
  return kept.map(car => car ?? near.shift() ?? null)
}

/** Metres from the middle of the road where a wall may stand. */
const outside = Array.from({ length: 9 }, (_, i) => 4.6 + 1.3 * i)

/** How high the ground stands beside the road, and how far from the rider, to his left and to his right. */
export function walls(profile: (s: number, u: number) => number, { s, u }: Pick<RideSound, "s" | "u">) {
  return [-1, 1].map(side => {
    const tops = outside.map(out => profile(s, side * out))
    const foot = outside.find((_, i) => tops[i]! > 1.6) ?? 25
    return { distance: foot - side * u, height: Math.max(0, ...tops) }
  })
}
