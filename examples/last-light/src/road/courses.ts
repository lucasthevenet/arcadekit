import type { Vec } from "../world/mesh.ts"
import { canyon } from "./canyon.ts"
import { coast } from "./coast.ts"
import { forest } from "./forest.ts"
import type { Road } from "./road.ts"

export const courseIds = ["coast", "canyon", "forest"] as const
export type CourseId = (typeof courseIds)[number]

/** A layer of tall clouds, and thin ice far above it. Lengths are in metres. */
export interface Clouds {
  /** 0 clear to 1 overcast, on the sun's side of the sky and on the other. */
  readonly cover: readonly [toward: number, away: number]
  /** The height of their flat undersides, and from there to the highest tops. */
  readonly base: number
  readonly depth: number
  /** How wide a cloud is. */
  readonly size: number
  /** How much of the ice there is, 0 to 1. */
  readonly ice: number
  /** 0 to 1. Every number puts the clouds in other places. */
  readonly seed: number
}

/** The light of one evening. Colours are linear radiance, and `sun` points towards the sun. */
export interface Evening {
  readonly sun: Vec
  readonly sunlight: Vec
  readonly zenith: Vec
  readonly horizon: Vec
  readonly glow: Vec
  readonly ground: Vec
  readonly clouds: Clouds
  /** How much of the sky trees and walls hide from the road and the air above it. 0 is open land. */
  readonly shelter: number
  /** Extinction per metre at `hazeLevel`, and the height over which it falls to a third. */
  readonly haze: number
  readonly hazeDepth: number
  readonly hazeLevel: number
  /** How bright the air itself is where the sun gets through, for shafts between trees. 1 is dry air by the sea. */
  readonly shafts: number
  /** The way the wind blows, as a unit vector on the ground, and its speed in metres per second. */
  readonly wind: readonly [x: number, z: number, speed: number]
}

/** What the road means to a place away from it. */
export interface Beside {
  /** Metres right of the road. Further out every stretch of road counts a little, so this only gives a direction. */
  readonly u: number
  /** How high the road runs about there, and how high the outer edge of its profile lies on this side of it. */
  readonly level: number
  readonly rim: number
  /** 0 beside the road to 1 where the land stands by itself. */
  readonly wild: number
}

/** The wide land beyond the course's own profile. */
export interface Relief {
  /** Height at a place in the world. Beside the road the profile fades into it, 11 to 27 metres out. */
  readonly land: (x: number, z: number, beside: Beside) => number
  /** Metres inland from the waterline, negative over the sea. A land without this has no sea. */
  readonly shore?: (x: number, z: number) => number
  /** How far bare rock stands out of the ground, 0 to 1, `u` metres right of the road. */
  readonly bare?: (x: number, z: number, u: number) => number
}

export interface Course {
  readonly id: CourseId
  readonly title: string
  readonly road: Road
  /** Where a ride starts, where its clock stops, and where the board has rolled to a halt. */
  readonly start: number
  readonly finish: number
  readonly stop: number
  /** Height of the land above the road's edge, `u` metres right of the middle. */
  readonly profile: (s: number, u: number) => number
  readonly relief: Relief
  /** Where the camera rides, by place on the road: metres to the rider's right, and above the road. */
  readonly view: (s: number) => readonly [side: number, height: number]
  readonly evening: Evening
}

export const courses: Readonly<Record<CourseId, Course>> = { coast, canyon, forest }
