/** What the two roots offer to the nodes below them. They are apart from how the roots are made, so nobody imports a circle. */
import type { Effect } from "effect"
import { Node, type Player } from "arcadekit"

export interface Vec {
  readonly x: number
  readonly y: number
}

/** What a boat asks of the race it sails in. */
export class Race extends Node.Contract<Race, {
  readonly phase: Effect.Effect<"Start" | "Racing" | "Over">
  readonly laps: number
  /** The next buoy of a boat that has rounded `count` so far. */
  readonly next: (count: number) => Effect.Effect<Vec>
  readonly lapOf: (count: number) => number
  /** Where every boat is, in the order of the roster. */
  readonly fleet: Effect.Effect<readonly Sailing[]>
  readonly finished: Effect.Effect<readonly Player.Id[]>
}>()("Race") {}

/** What everybody sees of a boat. */
export interface Sailing extends Vec {
  readonly player: Player.Id
  readonly heading: number
  readonly speed: number
  readonly rounded: number
  /** Seconds of boost that are left. */
  readonly boost: number
}

/** The root of the page. */
export class App extends Node.Contract<App, {
  /** A race for this many people at this machine. */
  readonly newRace: (players: number) => Effect.Effect<void>
  readonly toTitle: (winner: string | null) => Effect.Effect<void>
  readonly quit: Effect.Effect<void>
}>()("Game") {}
