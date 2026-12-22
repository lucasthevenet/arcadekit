/**
 * What surrounds a simulation headless: the local pass, the recording, and a peer that corrects itself by rollback.
 *
 * Sampling stays at the device boundary, so a host tick here starts from frames that are already sampled. `peer` now
 * drives the real `timeline`; phase 4 of `design/rendering-api/PLAN.md` replaces `machine` with the host.
 */
import { type Frame, neutral } from "../../input/frame.js"
import type { Program } from "./program.js"
import type { Fact, Input, State } from "./records.js"
import { sessionTimeline } from "./timeline.js"

export interface Machine {
  /** The local tree. */
  readonly shell: State
  /** The simulation behind it. */
  readonly state: State
  /** The frames after the local pass, which is what a replay needs. */
  readonly recording: readonly Input[]
  readonly tick: (raw: Readonly<Record<string, Frame>>) => void
}

/** One machine: local scenes in front, one session behind them at `path`. Seats and players share ids. */
export function machine(local: Program, simulation: Program, path: string, seats: readonly string[]): Machine {
  let shell = local.start(seats), state = simulation.start(seats)
  const recording: Input[] = []
  return {
    get shell() { return shell },
    get state() { return state },
    recording: recording as readonly Input[],
    tick(raw) {
      const input: Input = { roster: seats, frames: raw }
      const passed: Input = {
        roster: seats,
        frames: Object.fromEntries(seats.map(seat => [seat, local.pass(shell, input, path, seat)]))
      }
      const confirmed: Fact[] = []
      state = simulation.tick(state, passed, { emitted: fact => confirmed.push(fact) })
      recording.push(passed)
      shell = local.tick(shell, { ...input, confirmed })
    }
  }
}

/** The result of a peer that corrects its predictions by rollback. */
export interface Peer {
  readonly state: State
  readonly mispredicted: number
  /** Confirmed events, in tick order, as a local scene hears them. */
  readonly heard: readonly Fact[]
}

/**
 * A peer that knows its own frames at once and everything else `delay` ticks late, and corrects itself by rollback.
 *
 * It is a thin driver over the real `timeline`: submit what is known, settle what has arrived, predict the rest. The
 * conformance checks therefore exercise the rollback the package ships, not a second copy of it.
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
      const { roster, frames } = truth[late]!
      line.enroll(tickOf(late), roster)
      for (const player of roster) line.submit(tickOf(late), player, frames[player] ?? neutral)
      line.settle(tickOf(late))
    }
    if (now < truth.length && delay > 0) line.advance()
  }
  return { state: line.confirmed, mispredicted: line.progress().mispredicted, heard: heard as readonly Fact[] }
}
