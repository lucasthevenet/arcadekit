import type { Course } from "../road/courses.ts"

/** What the rules tell the picture about one skater. All of it is already blended between two ticks. */
export interface RiderState {
  /** Metres along the road and to the right of its middle. */
  readonly s: number
  readonly u: number
  /** Metres per second along the road and to the right. */
  readonly v: number
  readonly vu: number
  /** -1 left to 1 right. */
  readonly steer: number
  /** 0 upright to 1 folded behind the knees. */
  readonly tuck: number
  /** 0 rolling to 1 with the board fully across the road, and the side the lowered hand is on: -1 left, 1 right. */
  readonly slide: number
  readonly side: number
  /** The sideways acceleration the wheels supply, in m/s². The body leans into it. */
  readonly carve: number
  /** How close the wheels are to letting go, 0 to 1. */
  readonly strain: number
  /** How hard another rider or a kerb has just knocked this one, 0 to 1. */
  readonly sway: number
  /** Seconds since the fall began, or null while riding. `cause` is what ended the ride. */
  readonly fallen: number | null
  readonly cause: "edge" | "car" | "rock" | "rider" | null
  /** Seconds since the finish line, or null before it. */
  readonly finished: number | null
}

export interface CarState {
  readonly id: number
  readonly s: number
  readonly u: number
  readonly v: number
  /** 1 drives down the road, -1 comes up. */
  readonly direction: number
  readonly paint: number
  /** Deceleration in m/s². The nose dips with it. */
  readonly brake: number
}

/** A stone or a cone. Height is above the road; `spin` is how far it has turned about its rolling axis. */
export interface PropState {
  readonly id: number
  readonly kind: "stone" | "cone"
  readonly s: number
  readonly u: number
  readonly y: number
  readonly spin: number
  readonly size: number
}

/** One moment of a ride. */
export interface Moving {
  readonly course: Course
  readonly player: RiderState
  readonly rival: RiderState | null
  readonly cars: readonly CarState[]
  readonly props: readonly PropState[]
  /** Metres along the road to the first cone of roadworks as they were set up, or null on a ride without any. */
  readonly works: number | null
  /** 1 is real time. The world slows down past the finish line, and stands still in a pause. */
  readonly pace: number
}

export interface SceneState extends Moving {
  /** Changes whenever a ride starts again. Every memory of the last picture is dropped with it. */
  readonly ride: string
}
