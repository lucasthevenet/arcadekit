/**
 * A peer that corrects itself by rollback, for the tests of the node kernel.
 */
import { neutral } from "../packages/arcadekit/src/input/frame.js"
import type { Program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Fact, Input, State } from "../packages/arcadekit/src/internal/kernel/records.js"
import { sessionTimeline } from "../packages/arcadekit/src/internal/kernel/timeline.js"

/** The result of a peer that corrects its predictions by rollback. */
export interface Peer {
  readonly state: State
  readonly mispredicted: number
  /** What confirmed ticks emitted, in tick order, as a page hears it. */
  readonly heard: readonly Fact[]
}

/**
 * A peer that knows its own frames at once and everything else `delay` ticks late, and corrects itself by rollback.
 *
 * It is a thin driver over the real `timeline`: submit what is known, settle what has arrived, predict the rest. The
 * tests therefore exercise the rollback the package ships, not a second copy of it.
 */
export function peer(
  simulation: Program, start: State, truth: readonly Input[], own: string, delay: number
): Peer {
  const heard: Fact[] = []
  const line = sessionTimeline(simulation, start, { onConfirmed: ({ facts }) => heard.push(...facts) })
  const tickOf = (index: number) => start.tick + index + 1
  for (let now = 0; now < truth.length + delay; now++) {
    const mine = now < truth.length ? truth[now]!.frames[own] : undefined
    if (mine) line.submit(tickOf(now), own, mine)
    const late = now - delay
    if (late >= 0) {
      const { players, frames, told = [] } = truth[late]!
      line.enroll(tickOf(late), players)
      line.tell(tickOf(late), told)
      for (const { id: player } of players) line.submit(tickOf(late), player, frames[player] ?? neutral)
      line.settle(tickOf(late))
    }
    if (now < truth.length && delay > 0) line.advance()
  }
  return { state: line.confirmed, mispredicted: line.progress().mispredicted, heard: heard as readonly Fact[] }
}
