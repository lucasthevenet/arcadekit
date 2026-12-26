import { Message, Node } from "arcadekit"
import { Effect, Schema } from "effect"
import { courseIds, type Course, type CourseId } from "../road/courses.ts"

export const Cause = Schema.Literals(["edge", "car", "rock", "rider"])
export type Cause = typeof Cause.Type
/** The part of a car that a rider met. */
export const Face = Schema.Literals(["front", "back", "side"])
export type Face = typeof Face.Type

/** One skater. The player and the rival are the same machine with different hands on the controls. */
export interface Rider {
  /** Metres along the road and to the right of its middle, and how fast both of them change. */
  readonly s: number
  readonly u: number
  readonly v: number
  readonly vu: number
  readonly steer: number
  readonly tuck: number
  /** How far the board is across the road, 0 to 1, and the side of the lowered hand. */
  readonly slide: number
  readonly side: -1 | 1
  /** Ticks the slide has been asked for, and ticks a tapped one still lasts after the release. */
  readonly held: number
  readonly tapped: number
  /** Sideways acceleration the wheels supply, in m/s². */
  readonly carve: number
  /** How far the body leans to the right, in radians. It follows the pull of the wheels a little later. */
  readonly lean: number
  /** How near the wheels are to letting go, 0 to 1. */
  readonly strain: number
  /** What is left of a knock by the other rider or a car, 0 to 1, and the side it pushes to. */
  readonly sway: number
  readonly pushed: number
  /** The car he leaned on last and the ticks since then. It is gone once he has been clear of it for a while. */
  readonly leaned: { readonly car: number; readonly since: number } | null
  /** The fall, or null while riding. The pose stays as it was at the fall, and the speed dies away. */
  readonly fallen: {
    readonly ticks: number
    readonly cause: Cause
    /** What a stone or a car has left of his speed along the road, in m/s. */
    readonly left?: number
    /** The car that did it, and how fast they met, in m/s. */
    readonly met?: { readonly car: number; readonly face: Face; readonly speed: number }
  } | null
  /** Seconds on the clock at the line, worked out between two ticks. */
  readonly finished: number | null
}

/** A car that has yet to come. It enters the road out of sight, in time for the metre where it meets the rider. */
export interface Meeting {
  /** Its place in the ride's plan. No other car of the same ride ever gets it. */
  readonly id: number
  /** The metre of road where it should meet the rider, whatever the rider's speed. */
  readonly meet: number
  readonly direction: -1 | 1
  /** Which paint it wears, and the speed it likes. One that likes 0 is parked. */
  readonly paint: number
  readonly cruise: number
}

export interface Car extends Meeting {
  readonly s: number
  readonly u: number
  readonly v: number
  readonly brake: number
  /** Whether the player has gone by it, or touched it on the way, which pays nothing. */
  readonly passed: boolean
  /** Whether somebody who fell has touched it. Its driver stops and stays. */
  readonly struck: boolean
}

/** A stone from the hill, or a cone. `y` is the height of its middle above the road's edge. */
export interface Prop {
  readonly id: number
  readonly kind: "stone" | "cone"
  readonly s: number
  readonly u: number
  readonly y: number
  /** While a stone waits on the hill, these are the speeds it will start with. */
  readonly vs: number
  readonly vu: number
  readonly vy: number
  /** The radius of a stone or the height of a cone, in metres. */
  readonly size: number
  /** How far it has turned, in radians. */
  readonly spin: number
  readonly resting: boolean
}

export interface Event {
  readonly kind: "rocks" | "works"
  /** The first and the last metre that is blocked. */
  readonly start: number
  readonly end: number
  /** The middle of the way through, in metres right of the road's middle. It is free for a metre to either side. */
  readonly way: number
  /** Seconds the stones need until all of them lie still. */
  readonly lead: number
  readonly stage: "waiting" | "begun" | "cleared"
}

/** The time of the ride. */
export interface Moment {
  /** Ticks since the picture opened. */
  readonly ticks: number
  /** Seconds the world had moved before this tick, and by how many this tick moves it on. */
  readonly from: number
  readonly dt: number
  /** 1 is real time. After the line the world slows down to 0.24, and once a fall has been watched it stands still. */
  readonly pace: number
}

/** What the player has done so far. */
export interface Tally {
  /** The clock on the screen, in seconds. It stops at the line and at a fall. */
  readonly time: number
  /** Points for sliding, and for everything else. */
  readonly slides: number
  readonly points: number
  /** Close passes and cleared events in a row, 1 to 3, and the ticks until the row ends. */
  readonly chain: number
  readonly linked: number
  /** The slide that is going on or the last one, and the ticks since it ended. No metres before the first. */
  readonly run: { readonly metres: number; readonly points: number; readonly since: number }
  readonly topSpeed: number
  /** The least room left to a car, in metres between the two bodies, or null before the first pass. */
  readonly closest: number | null
  readonly overtook: boolean
}

/** A whole ride at one tick, for whoever draws it or lets it be heard. */
export interface RideState extends Omit<Tally, "linked"> {
  readonly ticks: number
  /** Seconds the world has moved. Unlike `time` they run on after the line, at the pace of the world. */
  readonly clock: number
  readonly pace: number
  readonly player: Rider
  readonly rival: Rider
  readonly cars: readonly Car[]
  readonly props: readonly Prop[]
  readonly event: Event | null
  /** The ride is steered by thumbs on a glass, so no thumb at all means a tuck. */
  readonly glass: boolean
}

/** Both riders have moved. `was` is where they came from. */
export interface Moved {
  readonly was: { readonly player: Rider; readonly rival: Rider }
  /** Whether the player touched a car on the way. */
  readonly scraped: boolean
}

/** The speed that a stone which brings a rider down leaves him, and the one at which it throws him aside, in m/s. */
export interface Trip {
  readonly left: number
  readonly aside: number
}

export const RideProps = Schema.Struct({
  course: Schema.Literals(courseIds),
  /** Which ride on this road it is. It decides the traffic, so a lost ride comes back unchanged. */
  number: Schema.Int,
  /** The time in seconds the rival means to finish in. */
  goal: Schema.Finite,
  /** Nobody is at the controls: the ride shows itself. */
  demo: Schema.Boolean,
  /** Help through the first bend, and hints on the way. */
  beginner: Schema.Boolean
})
export interface RideProps {
  readonly course: CourseId
  readonly number: number
  readonly goal: number
  readonly demo: boolean
  readonly beginner: boolean
}

/** What everybody on the road can ask of the ride. */
export class Ride extends Node.Contract<Ride, {
  readonly course: Course
  readonly goal: number
  readonly demo: boolean
  readonly beginner: boolean
  readonly moment: Effect.Effect<Moment>
  readonly player: Effect.Effect<Rider>
  readonly rival: Effect.Effect<Rider>
  readonly moved: Node.Signal<Moved>
  readonly event: Effect.Effect<Event | null>
  readonly props: Effect.Effect<readonly Prop[]>
  /** Ride through whatever lies on the road. */
  readonly strike: (rider: Rider, before: Rider) => Effect.Effect<{ readonly rider: Rider; readonly blow: Trip | null }>
  /** The event lies behind the player. */
  readonly clear: Effect.Effect<void>
  /** Every car, and what it was a tick ago. */
  readonly cars: Effect.Effect<readonly { readonly car: Car; readonly was: Car }[]>
  /** Remember of these cars that they are passed, or struck. */
  readonly mark: (what: "passed" | "struck", cars: ReadonlySet<number>) => Effect.Effect<void>
  readonly tally: Effect.Effect<Tally>
  readonly state: Effect.Effect<RideState>
}>()("Ride") {}

/** Do something in every tick in which the world moves. */
export const moving = <R>(step: (now: Moment) => Effect.Effect<unknown, never, R>) =>
  Node.process(Effect.gen(function* () {
    const ride = yield* Ride
    const now = yield* ride.moment
    if (now.pace > 0) yield* step(now)
  }))

/** A car went by with little room. `between` is true when two were passed at once. */
export class Passed extends Message.make("Passed", {
  points: Schema.Int, side: Schema.Finite, between: Schema.Boolean
}) {}
export class Overtook extends Message.make("Overtook", { points: Schema.Int }) {}
export class Cleared extends Message.make("Cleared", {
  points: Schema.Int, what: Schema.Literals(["rocks", "works"])
}) {}
/** A bend is near that this speed will not hold. */
export class Warned extends Message.make("Warned") {}
/** What a beginner should try next. */
export class Advised extends Message.make("Advised", { what: Schema.Literals(["tuck", "slide"]) }) {}
/** A knock that the rider stays up through. `by` is there when a car gave it and not the rival. */
export class Bumped extends Message.make("Bumped", {
  force: Schema.Finite, by: Schema.optionalKey(Schema.Literal("car"))
}) {}
/**
 * `advice` says what went wrong at an edge: the bend was taken too fast, or its inside was cut. `met` says how a rider
 * and a car came together, with their speed against each other in m/s.
 */
export class Crashed extends Message.make("Crashed", {
  cause: Cause,
  advice: Schema.Literals(["fast", "cut", "none"]),
  met: Schema.optionalKey(Schema.Struct({ face: Face, speed: Schema.Finite }))
}) {}
export class Finished extends Message.make("Finished", {
  time: Schema.Finite,
  points: Schema.Int,
  won: Schema.Boolean,
  /** Seconds between the two riders at the line. */
  margin: Schema.Finite,
  topSpeed: Schema.Finite,
  closest: Schema.NullOr(Schema.Finite)
}) {}
