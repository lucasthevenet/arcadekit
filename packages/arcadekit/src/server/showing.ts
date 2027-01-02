/**
 * What a room shows its machines in place of the match. Without one, a machine gets the start of the match and then what
 * everybody does, so it has all of it. The room knows no more of a showing than this: `arcadekit/replication` makes one.
 */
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

export interface Shows {
  /** What the showing is called. A machine asks the room for it, in place of the game. */
  readonly name: string
  readonly version: number
  /** Begin to show a match, which runs so many ticks in a second, to one machine. */
  readonly begin: (match: string, rate: number) => Showing
}

/** What a machine asks a room for to be shown a match, so that it cannot be taken for a game of the same name. */
export const asking = ({ name }: { readonly name: string }) => `view ${name}`
