import { act, threatened } from "./actions.ts"
import { burn, land, swing, type Blow } from "./blows.ts"
import { seats, type Body, type Bout } from "./bout.ts"
import { shotBox } from "./boxes.ts"
import { forget, listen } from "./commands.ts"
import { edges } from "./controls.ts"
import { think } from "./cpu.ts"
import {
  bar, entrance, mark, maxHealth, phaseTicks, roundTicks, type DuelProps, type DuelState, type Fighter, type Look,
  type Mind
} from "./model.ts"
import { rebound, separate, travel } from "./movement.ts"
import { moves } from "./moves.ts"
import { after, celebrate, decide, enter, gather, reassemble, refill, type Verdict } from "./phases.ts"
import { fly, spend } from "./shots.ts"
import { carry, catches, part, pin, seize } from "./throws.ts"

export type { Verdict } from "./phases.ts"

const fresh = (look: Look, seat: Look, quick: boolean): Fighter => ({
  look, x: (seat ? 1 : -1) * (quick ? mark : mark + entrance.distance), y: 0, vx: 0, vy: 0, facing: seat ? -1 : 1,
  action: quick ? "idle" : "enter", frame: 0, turn: 0, stun: 0, health: maxHealth, fracture: 0,
  gold: bar, seams: 0, contact: "none", hits: 0, absorbed: 0, combo: 0, comboDamage: 0, buffer: { bit: 0, ticks: 0, way: 0 },
  tap: { bit: 0, ticks: 0 }, calm: 0, air: 0, wounds: [], wins: 0
})
export const blank: Mind = {
  plan: "wait", ticks: 0, hold: 0, seen: 0, felt: 0, shot: 0, route: "", step: 0, turtle: 0
}

export function begin({ looks, quick }: DuelProps): DuelState {
  return {
    tick: 0, phase: quick ? "ready" : "enter", phaseTick: 0, round: 1, clock: roundTicks, freeze: 0,
    fighters: [fresh(looks[0], 0, quick), fresh(looks[1], 1, quick)], shots: [], impacts: [], serial: 1, winner: -1,
    minds: [blank, blank], held: [0, 0]
  }
}

/** One tick of the fight. A pure function of the state, the controls and the random stream. */
export function advance(state: DuelState, props: DuelProps, hands: readonly [number, number], roll: () => number) {
  const fight = state.phase === "fight"
  const minds: [Mind, Mind] = [state.minds[0], state.minds[1]]
  const grip: [number, number] = [hands[0], hands[1]]
  for (const seat of seats) {
    const level = props.cpu[seat]
    if (level === null) continue
    grip[seat] = 0
    if (!fight) continue
    const thought = think(state, seat, level, roll)
    minds[seat] = thought.mind
    grip[seat] = thought.pad
  }
  const b: Bout = {
    props, f: [{ ...state.fighters[0] }, { ...state.fighters[1] }], tick: state.tick + 1, freeze: state.freeze,
    serial: state.serial, shots: state.shots, impacts: state.impacts,
    pads: fight ? [edges(grip[0], state.held[0]), edges(grip[1], state.held[1])] : [0, 0]
  }
  let { phase, phaseTick, round, clock, winner } = state
  const events: Verdict[] = []
  const still = b.freeze > 0
  if (still) b.freeze--
  if (fight) for (const seat of seats) listen(b.f[seat], b.pads[seat], still)

  switch (phase) {
    case "enter":
      enter(b, phaseTick)
      break
    case "ready":
      step(b)
      break
    case "fight": {
      if (still) break
      step(b)
      strikes(b)
      if (props.training) {
        refill(b)
        break
      }
      clock = Math.max(0, clock - 1)
      const caught = b.f.some(f => f.action === "held")
      if ((clock > 0 || caught) && b.f[0].health > 0 && b.f[1].health > 0) break
      winner = decide(b, clock <= 0 && b.f[0].health > 0 && b.f[1].health > 0)
      events.push({ _tag: "RoundWon", winner, round })
      phase = "broken"
      phaseTick = -1
      break
    }
    case "broken":
      if (still) break
      step(b)
      celebrate(b, phaseTick, winner)
      break
    case "whole":
      reassemble(b, phaseTick)
      break
    case "over":
      for (const f of b.f) f.frame++
      break
    default:
      phase satisfies never
  }

  phaseTick++
  if (phase !== "fight" && phaseTick >= phaseTicks[phase]) {
    const next = after(phase, [b.f[0].wins, b.f[1].wins])
    if (next === "whole") {
      round++
      clock = roundTicks
      minds[0] = blank
      minds[1] = blank
      gather(b)
    }
    if (next === "ready") for (const f of b.f) stand(f)
    if (next === "over") {
      const [p, q] = b.f
      winner = p.wins === q.wins ? -1 : p.wins > q.wins ? 0 : 1
      events.push({ _tag: "MatchWon", winner, ticks: b.tick })
    }
    phase = next
    phaseTick = 0
  }
  for (const f of b.f) tidy(f)
  const next: DuelState = {
    tick: b.tick, phase, phaseTick, round, clock, freeze: b.freeze, fighters: [b.f[0], b.f[1]], shots: b.shots,
    impacts: b.impacts, serial: b.serial, winner, minds, held: grip
  }
  return { next, events }
}

/** Both fighters act on what they see, then both move, then bodies make room for each other. */
function step(b: Bout) {
  const threats = [threatened(b, 0), threatened(b, 1)] as const
  for (const seat of seats) act(b, seat, threats[seat])
  carry(b)
  rebound(b, [travel(b, 0), travel(b, 1)])
  pin(b)
  separate(b)
  fly(b, owner => moves[b.f[owner].look].wave.shot!.life)
}

/** Judge everything that touches on this tick before any of it is felt, so a trade is fair to both. */
function strikes(b: Bout) {
  const blows: Blow[] = []
  for (const seat of seats) {
    const blow = swing(b, seat)
    if (blow) blows.push(blow)
  }
  for (const shot of b.shots) {
    const blow = burn(b, shot, shotBox(shot, b.f[shot.owner].look))
    if (blow) blows.push(blow)
  }
  const caught = seats.filter(seat => catches(b, seat))
  for (const blow of blows) {
    if (blow.shot) spend(b, blow.shot)
    land(b, blow)
  }
  // A strike beats a throw that would have caught on the same tick, and two throws undo each other.
  const holding = caught.filter(seat => b.f[seat].action === "grab")
  if (holding.length === 2) part(b)
  else if (holding.length === 1 && (blows.length === 0 || catches(b, holding[0]!))) seize(b, holding[0]!)
}

/** A round begins with empty hands. */
function stand(f: Body) {
  forget(f)
  if (f.action === "idle") return
  f.action = "idle"
  f.frame = 0
  f.turn++
  f.stun = 0
  f.vx = 0
}
/** A product can come out as -0, which a saved state would not keep. */
function tidy(f: Body) {
  f.x += 0
  f.vx += 0
  f.vy += 0
}
