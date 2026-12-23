/** What surrounds a simulation: sampling devices, the local pass, recording, and prediction for rollback. */
import {
  type Button, type Entry, type Fact, type Frame, type Input, isButton, type Json, neutral, type Program, type State
} from "./kernel.ts"

/** Action to the physical buttons that drive it. */
export type Bindings = Readonly<Record<string, readonly string[]>>
export interface Devices {
  /** Physical buttons that are down when the tick samples. */
  readonly down: readonly string[]
  /** Physical buttons that went down and up again since the last sample. */
  readonly tapped?: readonly string[]
  readonly axes?: Readonly<Record<string, number>>
}
export const idle: Devices = { down: [] }
/** What the views of a seat chose since the last sample, by action. No device makes a choice. */
export type Choices = Readonly<Record<string, readonly Json[]>>

/** One seat's raw frame. Bindings are known here and nowhere later, so press edges and press groups are found here. */
export function sample(bindings: Bindings, before: Devices, now: Devices, choices: Choices = {}): Frame {
  const went = [...now.down.filter(button => !before.down.includes(button)), ...now.tapped ?? []]
  const buttons = Object.entries(bindings).flatMap(([action, sources]): [string, Button][] => {
    const held = sources.some(source => now.down.includes(source))
    const pressed = sources.some(source => went.includes(source)) && !sources.some(source => before.down.includes(source))
    return held || pressed ? [[action, { held, pressed }]] : []
  })
  const groups = went.map(button => Object.keys(bindings).filter(action => bindings[action]!.includes(button)))
  return {
    ...neutral, actions: { ...now.axes, ...Object.fromEntries(buttons), ...choices },
    groups: groups.filter(group => group.length > 1)
  }
}

/** The best guess for a frame that has not arrived: held values continue, and nothing happens twice. */
export const predict = ({ actions }: Frame): Frame => ({
  ...neutral,
  actions: Object.fromEntries(Object.entries(actions).flatMap(([action, entry]): [string, Entry][] =>
    isButton(entry) ? [[action, { held: entry.held, pressed: false }]] : typeof entry === "number" ? [[action, entry]] : []))
})

/** One machine: local scenes in front, one local session behind them at `path`. Seats and players share ids. */
export function machine(local: Program, simulation: Program, path: string, bindings: Bindings, seats: readonly string[]) {
  let shell = local.start(seats), state = simulation.start(seats)
  let before: Readonly<Record<string, Devices>> = {}
  const recording: Input[] = []
  return {
    get shell() { return shell },
    get state() { return state },
    recording: recording as readonly Input[],
    tick(devices: Readonly<Record<string, Devices>>, choices: Readonly<Record<string, Choices>> = {}) {
      const raw = Object.fromEntries(seats.map(seat =>
        [seat, sample(bindings, before[seat] ?? idle, devices[seat] ?? idle, choices[seat])]))
      before = devices
      const input: Input = { roster: seats, frames: raw }
      const passed: Input = {
        roster: seats, frames: Object.fromEntries(seats.map(seat => [seat, local.pass(shell, input, path, seat)]))
      }
      const confirmed: Fact[] = []
      state = simulation.tick(state, passed, { emitted: fact => confirmed.push(fact) })
      recording.push(passed)
      shell = local.tick(shell, { ...input, confirmed })
    }
  }
}

/** A peer that knows its own frames at once and everything else `delay` ticks late, and corrects itself by rollback. */
export function peer(simulation: Program, start: State, truth: readonly Input[], own: string, delay: number) {
  const heard: Fact[] = []
  const saved = [start]
  let mispredicted = 0
  const known = (tick: number, latest: number): Input => {
    if (tick <= latest) return truth[tick]!
    const { roster, frames } = truth[latest] ?? { roster: start.roster, frames: {} }
    return { roster, frames: Object.fromEntries(roster.map(player =>
      [player, player === own ? truth[tick]!.frames[own]! : predict(frames[player] ?? neutral)])) }
  }
  for (let now = 0; now < truth.length + delay; now++) {
    const late = now - delay
    if (late >= 0) {
      const last = saved.length - 1, guess = JSON.stringify(saved[late + 1])
      saved.length = late + 1
      // This tick is now confirmed, so what it emitted is final. Everything after it is predicted again.
      saved.push(simulation.tick(saved[late]!, truth[late]!, { emitted: fact => heard.push(fact) }))
      if (guess !== undefined && guess !== JSON.stringify(saved[late + 1])) mispredicted++
      for (let tick = late + 1; tick < last; tick++) saved.push(simulation.tick(saved[tick]!, known(tick, late)))
    }
    if (now < truth.length && delay > 0) saved.push(simulation.tick(saved[now]!, known(now, late)))
  }
  return { state: saved[truth.length]!, mispredicted, heard: heard as readonly Fact[] }
}
