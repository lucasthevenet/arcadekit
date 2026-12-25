import { Message, Scene } from "arcadekit"
import { Schema } from "effect"
import { courseIds } from "../road/courses.ts"
import { Skater } from "./controls.ts"

export const Cause = Schema.Literals(["edge", "car", "rock", "rider"])
export type Cause = typeof Cause.Type
/** The part of a car that a rider met. */
export const Face = Schema.Literals(["front", "back", "side"])
export type Face = typeof Face.Type

/** One skater. The player and the rival are the same machine with different hands on the controls. */
const Rider = Schema.Struct({
  /** Metres along the road and to the right of its middle, and how fast both of them change. */
  s: Schema.Finite,
  u: Schema.Finite,
  v: Schema.Finite,
  vu: Schema.Finite,
  steer: Schema.Finite,
  tuck: Schema.Finite,
  /** How far the board is across the road, 0 to 1, and the side of the lowered hand. */
  slide: Schema.Finite,
  side: Schema.Literals([-1, 1]),
  /** Ticks the slide has been asked for, and ticks a tapped one still lasts after the release. */
  held: Schema.Int,
  tapped: Schema.Int,
  /** Sideways acceleration the wheels supply, in m/s². */
  carve: Schema.Finite,
  /** How far the body leans to the right, in radians. It follows the pull of the wheels a little later. */
  lean: Schema.Finite,
  /** How near the wheels are to letting go, 0 to 1. */
  strain: Schema.Finite,
  /** What is left of a knock by the other rider or a car, 0 to 1, and the side it pushes to. */
  sway: Schema.Finite,
  pushed: Schema.Finite,
  /** The car he leaned on last and the ticks since then. It is gone once he has been clear of it for a while. */
  leaned: Schema.optionalKey(Schema.Struct({ car: Schema.Int, since: Schema.Int })),
  /** Ticks since the fall, or null while riding. The pose stays as it was at the fall, and the speed dies away. */
  fallen: Schema.NullOr(Schema.Struct({
    ticks: Schema.Int,
    cause: Cause,
    /** What a stone or a car has left of his speed along the road, in m/s. */
    left: Schema.optionalKey(Schema.Finite),
    /** The car that did it, and how fast they met, in m/s. */
    met: Schema.optionalKey(Schema.Struct({ car: Schema.Int, face: Face, speed: Schema.Finite }))
  })),
  /** Seconds on the clock at the line, worked out between two ticks. */
  finished: Schema.NullOr(Schema.Finite)
})
export type Rider = typeof Rider.Type

const Car = Schema.Struct({
  /** Its place in the ride's plan. No other car of the same ride ever gets it. */
  id: Schema.Int,
  s: Schema.Finite,
  u: Schema.Finite,
  v: Schema.Finite,
  direction: Schema.Literals([-1, 1]),
  /** Which paint it wears, and the speed it likes. One that likes 0 is parked. */
  paint: Schema.Int,
  cruise: Schema.Finite,
  /** The metre of road where it should meet the rider, whatever the rider's speed. */
  meet: Schema.Finite,
  brake: Schema.Finite,
  /** Whether the player has gone by it, or touched it on the way, which pays nothing. */
  passed: Schema.Boolean,
  /** Whether somebody who fell has touched it. Its driver stops and stays. */
  struck: Schema.Boolean
})
export type Car = typeof Car.Type

/** A car that has yet to come. It enters the road out of sight, in time for the metre where it meets the rider. */
const Meeting = Schema.Struct({
  id: Schema.Int,
  meet: Schema.Finite,
  direction: Schema.Literals([-1, 1]),
  cruise: Schema.Finite,
  paint: Schema.Int
})
export type Meeting = typeof Meeting.Type

/** A stone from the hill, or a cone. `y` is the height of its middle above the road's edge. */
const Prop = Schema.Struct({
  id: Schema.Int,
  kind: Schema.Literals(["stone", "cone"]),
  s: Schema.Finite,
  u: Schema.Finite,
  y: Schema.Finite,
  /** While a stone waits on the hill, these are the speeds it will start with. */
  vs: Schema.Finite,
  vu: Schema.Finite,
  vy: Schema.Finite,
  /** The radius of a stone or the height of a cone, in metres. */
  size: Schema.Finite,
  /** How far it has turned, in radians. */
  spin: Schema.Finite,
  resting: Schema.Boolean
})
export type Prop = typeof Prop.Type

const Event = Schema.Struct({
  kind: Schema.Literals(["rocks", "works"]),
  /** The first and the last metre that is blocked. */
  start: Schema.Finite,
  end: Schema.Finite,
  /** The middle of the way through, in metres right of the road's middle. It is free for a metre to either side. */
  way: Schema.Finite,
  /** Seconds the stones need until all of them lie still. */
  lead: Schema.Finite,
  stage: Schema.Literals(["waiting", "begun", "cleared"])
})
export type Event = typeof Event.Type

const state = Schema.Struct({
  /** Ticks since the picture opened. */
  ticks: Schema.Int,
  /** Seconds the world has moved. Unlike `time` they run on after the line, at the pace of the world. */
  clock: Schema.Finite,
  /** The clock on the screen, in seconds. It stops at the line and at a fall. */
  time: Schema.Finite,
  /** 1 is real time. After the line the world slows down to 0.24, and once a fall has been watched it stands still. */
  pace: Schema.Finite,
  player: Rider,
  rival: Rider,
  cars: Schema.Array(Car),
  /** The cars that have yet to come, nearest first. */
  ahead: Schema.Array(Meeting),
  props: Schema.Array(Prop),
  event: Schema.NullOr(Event),
  /** Points for sliding, and for everything else. */
  slides: Schema.Finite,
  points: Schema.Int,
  /** Close passes and cleared events in a row, 1 to 3, and the ticks until the row ends. */
  chain: Schema.Int,
  linked: Schema.Int,
  /** The slide that is going on or the last one, and the ticks since it ended. No metres before the first. */
  run: Schema.Struct({ metres: Schema.Finite, points: Schema.Finite, since: Schema.Int }),
  topSpeed: Schema.Finite,
  /** The least room left to a car, in metres between the two bodies, or null before the first pass. */
  closest: Schema.NullOr(Schema.Finite),
  overtook: Schema.Boolean,
  /** No bend before this metre is warned about again. */
  warned: Schema.Finite,
  /** The ride is steered by thumbs on a glass, so no thumb at all means a tuck. */
  glass: Schema.Boolean
})
export type RideState = typeof state.Type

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

export const Ride = Scene.simulation({
  name: "Ride",
  props: Schema.Struct({
    course: Schema.Literals(courseIds),
    /** Which ride on this road it is. It decides the traffic, so a lost ride comes back unchanged. */
    number: Schema.Int,
    /** The time in seconds the rival means to finish in. */
    goal: Schema.Finite,
    /** Nobody is at the controls: the ride shows itself. */
    demo: Schema.Boolean,
    /** Help through the first bend, and hints on the way. */
    beginner: Schema.Boolean
  }),
  input: Skater,
  model: state,
  shares: ({ model }) => model,
  emits: [Passed, Overtook, Cleared, Warned, Advised, Bumped, Crashed, Finished],
  invariants: {
    Forward: ({ model }) => model.player.v >= 0 && model.rival.v >= 0,
    Eased: ({ model }) =>
      [model.player, model.rival].every(r => r.tuck >= 0 && r.tuck <= 1 && r.slide >= 0 && r.slide <= 1),
    Chain: ({ model }) => model.chain >= 1 && model.chain <= 3,
    Traffic: ({ model }) => model.cars.length <= 3
  }
})
