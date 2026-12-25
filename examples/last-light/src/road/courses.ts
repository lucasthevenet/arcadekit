import type { Vec } from "../world/mesh.ts"
import type { Road } from "./road.ts"
import { coast } from "./coast.ts"

export type CourseId = "coast"

/** The light of one evening. Colours are linear radiance, and `sun` points towards the sun. */
export interface Evening {
  readonly sun: Vec
  readonly sunlight: Vec
  readonly zenith: Vec
  readonly horizon: Vec
  readonly glow: Vec
  readonly ground: Vec
  /** 0 clear to 1 overcast. */
  readonly clouds: number
  /** Extinction per metre at `hazeLevel`, and the height over which it falls to a third. */
  readonly haze: number
  readonly hazeDepth: number
  readonly hazeLevel: number
}

export interface Course {
  readonly id: CourseId
  readonly title: string
  readonly road: Road
  /** Where a ride starts, where its clock stops, and where the board has rolled to a halt. */
  readonly start: number
  readonly finish: number
  readonly stop: number
  /** Height of the land above the road's edge, `u` metres right of the middle. The land and the road's edge both use it. */
  readonly profile: (s: number, u: number) => number
  /** Where the camera rides, by place on the road: metres to the rider's right, and above the road. */
  readonly view: (s: number) => readonly [side: number, height: number]
  readonly evening: Evening
}

export const courses: Readonly<Record<CourseId, Course>> = { coast }
