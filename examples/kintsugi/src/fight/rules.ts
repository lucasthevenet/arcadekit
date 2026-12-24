import { arena, bar, maxHealth, phaseTicks, roundTicks, type DuelProps, type DuelState, type Fighter } from "./model.ts"
import { Bit, edges, held } from "./controls.ts"
import { gaits } from "./moves.ts"

export type Verdict =
  | { readonly _tag: "RoundWon"; readonly winner: -1 | 0 | 1; readonly round: number }
  | { readonly _tag: "MatchWon"; readonly winner: -1 | 0 | 1; readonly ticks: number }

const fresh = (look: 0 | 1, seat: 0 | 1): Fighter => ({
  look, x: seat ? 1.3 : -1.3, y: 0, vx: 0, vy: 0, facing: seat ? -1 : 1, action: "enter", frame: 0, turn: 0, stun: 0,
  health: maxHealth, fracture: 0, gold: bar, seams: 0, contact: "none", combo: 0, comboDamage: 0,
  buffer: { bit: 0, ticks: 0 }, air: 0, wounds: [], wins: 0
})

export function begin(props: DuelProps): DuelState {
  const mind = { plan: "wait", ticks: 0, hold: 0, seen: 0 }
  return {
    tick: 0, phase: props.quick ? "ready" : "enter", phaseTick: 0, round: 1, clock: roundTicks, freeze: 0,
    fighters: [fresh(props.looks[0], 0), fresh(props.looks[1], 1)], shots: [], impacts: [], serial: 1, winner: -1,
    minds: [mind, mind], held: [0, 0]
  }
}

/** One tick of the fight. A pure function of the state, the controls and the random stream. */
export function advance(state: DuelState, _props: DuelProps, hands: readonly [number, number], _roll: () => number) {
  const events: Verdict[] = []
  const pads = [edges(hands[0], state.held[0]), edges(hands[1], state.held[1])] as const
  const fight = state.phase === "fight"
  const done = !fight && state.phaseTick + 1 >= phaseTicks[state.phase as "enter"]
  const fighters = state.fighters.map((f, i): Fighter => {
    const pad = fight ? pads[i]! : 0
    const dir = Number(held(pad, Bit.Right)) - Number(held(pad, Bit.Left))
    const gait = gaits[f.look]
    const vx = dir * (dir === f.facing ? gait.walk : gait.back)
    const action = fight ? dir ? "walk" : "idle" : f.action === "enter" && done ? "idle" : f.action
    return {
      ...f, vx, x: Math.max(-arena.half, Math.min(arena.half, f.x + vx)), action,
      frame: action === f.action ? f.frame + 1 : 0, turn: action === f.action ? f.turn : f.turn + 1
    }
  }) as [Fighter, Fighter]
  const next: DuelState = {
    ...state, tick: state.tick + 1, fighters, held: [hands[0], hands[1]],
    phase: done ? state.phase === "enter" ? "ready" : "fight" : state.phase, phaseTick: done ? 0 : state.phaseTick + 1
  }
  return { next, events }
}
