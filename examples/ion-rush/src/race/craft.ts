import { Message, Node } from "arcadekit"
import { Schema, type Effect } from "effect"

// Progress along the centre line is cumulative, including for lapped rivals.
// Only the track lookup and renderer wrap it back to a point on the circuit.
export interface Craft {
  readonly distance: number
  readonly x: number
  readonly speed: number
}

// What every craft can ask of the race it flies in.
export class Race extends Node.Contract<
  Race,
  {
    // Ticks since the green light. Negative during the countdown.
    readonly clock: Effect.Effect<number>
    readonly pilot: Effect.Effect<Flight>
    readonly rivals: Effect.Effect<readonly Craft[]>
    // The pilot's place, first is 1.
    readonly place: Effect.Effect<number>
  }
>()("Race") {}

export interface Flight extends Craft {
  readonly lean: number
  readonly charge: number
  // Ticks of boost and of the impact flash that are left.
  readonly boost: number
  readonly hit: number
  readonly splits: readonly number[]
  readonly finished: boolean
}

export class Countdown extends Message.make("Countdown", { seconds: Schema.Int }) {}
export class Boosted extends Message.make("Boosted") {}
export class Impact extends Message.make("Impact") {}
export class Finished extends Message.make("Finished", { ticks: Schema.Int, place: Schema.Int }) {}

export function approach(value: number, target: number, step: number) {
  return value + Math.max(-step, Math.min(step, target - value))
}
