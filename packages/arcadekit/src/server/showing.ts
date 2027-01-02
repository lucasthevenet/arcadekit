/**
 * What a room shows its machines in place of the match. Without one, a machine gets the start of the match and then what
 * everybody does, so it has all of it. The room knows no more of a showing than this: `arcadekit/replication` makes one.
 */
import type { Game } from "../internal/kernel/game.js"
import type { State } from "../internal/kernel/records.js"

/** What one machine is shown. */
export interface Showing {
  /**
   * What is to go to the machine now, which plays these players, or nobody. It is asked in every beat in which the machine
   * has taken all that went before, also when no tick has been confirmed since. If it throws, only this machine is out.
   */
  readonly due: (confirmed: State, players: readonly string[]) => readonly string[]
  /** Take a packet of the machine, unless it is of the room. If it throws, the machine is out. */
  readonly hear: (packet: string) => boolean
}

/** `R` is what it needs of the program, besides what its game does. */
export interface Shows<out G = Game, out R = never> {
  readonly "~arcadekit/Requirements"?: (_: never) => R
  /** The game whose matches it shows. */
  readonly game: G
  /** What a machine has to ask the room for, in place of the game. */
  readonly name: string
  readonly version: number
  /** Begin to show a match to one machine. */
  readonly begin: (match: string) => Showing
}
