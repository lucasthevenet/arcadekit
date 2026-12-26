import { Context, Effect, Schema, type Stream } from "effect"
import { Node } from "arcadekit"
import type { CourseId } from "../road/courses.ts"

/** What stays on this machine for one road: the best time, the most points, and the number of the ride to come. */
export const Records = Schema.Record(
  Schema.String,
  Schema.Struct({ time: Schema.Finite, points: Schema.Int, number: Schema.Int })
)
export type Records = typeof Records.Type

/**
 * Why there is no picture: the browser has no WebGPU, it hides it from this address, it could not start the graphics
 * card, or a file of the game did not arrive.
 */
export type Trouble = "browser" | "address" | "device" | "connection"
/** Another try helps only where the browser has WebGPU to offer. */
export const hopeless = (trouble: Trouble | null) => trouble === "browser" || trouble === "address"

/** A sound with a moment of its own. What goes on during a ride, a fall too, is heard from the state of the ride. */
export type Cue =
  | "move" | "choose" | "back"
  | "start" | "warning" | "bump" | "dent" | "finish" | "lost"
  | "pass" | "horn" | "points" | "overtake"

/** Each cue uses what makes sense for it. */
export interface CueOptions {
  /** Where it happened: -1 left, 0 middle, 1 right. */
  readonly side?: number
  /** How hard it was, 0 to 1. */
  readonly force?: number
  /** The place in a row of points, from 1. Every step sounds higher. */
  readonly chain?: number
}

/** What the game asks of the browser. The picture, the sound and the saved times are no part of its rules. */
export interface Services {
  readonly road: CourseId
  readonly records: Records
  readonly save: (road: CourseId, records: Records) => Effect.Effect<void>
  /** Make a road ready for the picture. Tells how far it is, 0 to 1, and ends when it is there. */
  readonly load: (road: CourseId) => Stream.Stream<number, Trouble>
  /** The page goes out of sight. */
  readonly away: Stream.Stream<void>
  /**
   * Tells again and again how fast the player who fell slides in the picture, in miles an hour. The rules only know
   * where he will lie.
   */
  readonly body: Stream.Stream<number>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  readonly rest: (resting: boolean) => Effect.Effect<void>
  readonly play: (cue: Cue, options?: CueOptions) => Effect.Effect<void>
}
export class Platform extends Context.Service<Platform, Services>()("last-light/Platform") {}

/** Have the browser do something beside the game. */
export const ask = (what: (platform: Services) => Effect.Effect<void>) => Node.fork(Platform.use(what))
