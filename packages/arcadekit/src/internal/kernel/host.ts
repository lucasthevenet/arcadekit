/**
 * What surrounds a simulation headless: the local pass, the recording, and a peer that corrects itself by rollback.
 *
 * Sampling stays at the device boundary, so a host tick here starts from frames that are already sampled. Phase 3 of
 * `design/rendering-api/PLAN.md` replaces `peer` with the real timeline, and phase 4 replaces `machine` with the host.
 */
import { type Frame, neutral, predict } from "../../input/frame.js"
import type { Program } from "./program.js"
import type { Fact, Input, State } from "./records.js"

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

/** A peer that knows its own frames at once and everything else `delay` ticks late, and corrects itself by rollback. */
export function peer(
  simulation: Program, start: State, truth: readonly Input[], own: string, delay: number
): Peer {
  const heard: Fact[] = []
  const saved = [start]
  let mispredicted = 0
  const known = (tick: number, latest: number): Input => {
    if (tick <= latest) return truth[tick]!
    const { roster, frames } = truth[latest] ?? { roster: start.roster, frames: {} }
    return {
      roster,
      frames: Object.fromEntries(roster.map(player =>
        [player, player === own ? truth[tick]!.frames[own]! : predict(frames[player] ?? neutral)]))
    }
  }
  for (let now = 0; now < truth.length + delay; now++) {
    const late = now - delay
    if (late >= 0) {
      const last = saved.length - 1, guess = JSON.stringify(saved[late + 1])
      saved.length = late + 1
      // This tick is now confirmed, so its events are final. Everything after it is predicted again.
      saved.push(simulation.tick(saved[late]!, truth[late]!, { emitted: fact => heard.push(fact) }))
      if (guess !== undefined && guess !== JSON.stringify(saved[late + 1])) mispredicted++
      for (let tick = late + 1; tick < last; tick++) saved.push(simulation.tick(saved[tick]!, known(tick, late)))
    }
    if (now < truth.length && delay > 0) saved.push(simulation.tick(saved[now]!, known(now, late)))
  }
  return { state: saved[truth.length]!, mispredicted, heard: heard as readonly Fact[] }
}
