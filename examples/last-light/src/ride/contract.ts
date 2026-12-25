import { Message, Scene } from "arcadekit"
import { Schema } from "effect"
import { Skater } from "./controls.ts"

export const Cause = Schema.Literals(["edge", "car", "rock", "rider"])
export type Cause = typeof Cause.Type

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
  /** How near the wheels are to letting go, 0 to 1. */
  strain: Schema.Finite,
  /** What is left of a knock by the other rider, 0 to 1, and the side it pushes to. */
  sway: Schema.Finite,
  pushed: Schema.Finite,
  /** Ticks since the fall, or null while riding. */
  fallen: Schema.NullOr(Schema.Struct({ ticks: Schema.Int, cause: Cause })),
  /** Seconds on the clock at the line, worked out between two ticks. */
  finished: Schema.NullOr(Schema.Finite)
})
export type Rider = typeof Rider.Type

const Car = Schema.Struct({
  id: Schema.Int,
  s: Schema.Finite,
  u: Schema.Finite,
  v: Schema.Finite,
  direction: Schema.Literals([-1, 1]),
  /** Which paint it wears, and the speed it likes. */
  paint: Schema.Int,
  cruise: Schema.Finite,
  /** The metre of road where it should meet the rider, whatever the rider's speed. */
  meet: Schema.Finite,
  brake: Schema.Finite,
  passed: Schema.Boolean
})
export type Car = typeof Car.Type

/** A stone that fell on the road, or a cone. `y` is the height of its middle above the road. */
const Prop = Schema.Struct({
  id: Schema.Int,
  kind: Schema.Literals(["stone", "cone"]),
  s: Schema.Finite,
  u: Schema.Finite,
  y: Schema.Finite,
  vs: Schema.Finite,
  vu: Schema.Finite,
  vy: Schema.Finite,
  size: Schema.Finite,
  spin: Schema.Finite,
  resting: Schema.Boolean
})
export type Prop = typeof Prop.Type

const state = Schema.Struct({
  /** Ticks since the picture opened. The clock on the screen is `time`, in seconds. */
  ticks: Schema.Int,
  time: Schema.Finite,
  /** 1 is real time. After the line the world slows down and then stands still. */
  pace: Schema.Finite,
  player: Rider,
  rival: Rider,
  cars: Schema.Array(Car),
  props: Schema.Array(Prop),
  /** Points for sliding, and for everything else. */
  slides: Schema.Finite,
  points: Schema.Int,
  /** Close passes and cleared events in a row, 1 to 3, and the ticks until the row ends. */
  chain: Schema.Int,
  linked: Schema.Int,
  /** The slide that is going on, or the last one for a moment after it ended. */
  run: Schema.Struct({ metres: Schema.Finite, points: Schema.Finite, since: Schema.Int }),
  topSpeed: Schema.Finite,
  /** The least room left to a car, in metres between the two bodies, or null before the first pass. */
  closest: Schema.NullOr(Schema.Finite),
  overtook: Schema.Boolean
})
export type RideState = typeof state.Type

/** A car went by with little room. `between` is true when two were passed at once. */
export class Passed extends Message.make("Passed", { points: Schema.Int, side: Schema.Finite, between: Schema.Boolean }) {}
export class Overtook extends Message.make("Overtook", { points: Schema.Int }) {}
export class Cleared extends Message.make("Cleared", { points: Schema.Int, what: Schema.Literals(["rocks", "works"]) }) {}
/** A bend is near that this speed will not hold. */
export class Warned extends Message.make("Warned") {}
/** What a beginner should try next. */
export class Advised extends Message.make("Advised", { what: Schema.Literals(["tuck", "slide"]) }) {}
export class Bumped extends Message.make("Bumped", { force: Schema.Finite }) {}
export class Crashed extends Message.make("Crashed", { cause: Cause, advice: Schema.Literals(["fast", "cut", "none"]) }) {}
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
    course: Schema.Literals(["coast"]),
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
    Eased: ({ model }) => [model.player, model.rival].every(r => r.tuck >= 0 && r.tuck <= 1 && r.slide >= 0 && r.slide <= 1),
    Chain: ({ model }) => model.chain >= 1 && model.chain <= 3
  }
})
