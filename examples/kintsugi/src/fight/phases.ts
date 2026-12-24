import { airborne, begin, free, impact, moveOf, other, seats, settle, type Bout } from "./bout.ts"
import { gild } from "./mend.ts"
import {
  entrance, mark, maxGold, maxHealth, rebuild, roundsToWin, victoryAt, type DuelState, type Look, type Phase
} from "./model.ts"

export type Verdict =
  | { readonly _tag: "RoundWon"; readonly winner: -1 | 0 | 1; readonly round: number }
  | { readonly _tag: "MatchWon"; readonly winner: -1 | 0 | 1; readonly ticks: number }
export type Winner = DuelState["winner"]

/** Ticks the last blow of a round hangs in the air. */
const lastBlow = 32
/** In training the health comes back after this many quiet ticks. */
const quiet = 70

const post = (seat: Look) => seat === 0 ? -mark : mark

/** Both walk on and then stand for their pose. */
export function enter(b: Bout, phaseTick: number) {
  const { from, to, distance } = entrance
  for (const seat of seats) {
    const f = b.f[seat]
    f.frame++
    const walking = phaseTick >= from && phaseTick < to
    f.vx = walking ? f.facing * distance / (to - from) : 0
    f.x = phaseTick >= to ? post(seat) : f.x + f.vx
  }
}

/** A round has been decided. The loser breaks, and a draw by the clock breaks nobody. */
export function decide(b: Bout, timeUp: boolean): Winner {
  const [p, q] = b.f
  const winner = p.health === q.health ? -1 : p.health > q.health ? 0 : 1
  for (const seat of seats) {
    const f = b.f[seat]
    if (winner === seat || timeUp && winner === -1) continue
    const { vx, vy } = f
    begin(f, "broken")
    f.vx = vx
    f.vy = vy
    impact(b, { kind: "break", x: f.x, y: f.y + 1.1, toward: f.facing === 1 ? -1 : 1, strength: 4, by: other(seat) })
  }
  for (const seat of seats) {
    if (winner === seat || winner === -1) b.f[seat].wins = Math.min(roundsToWin, b.f[seat].wins + 1)
  }
  b.freeze = Math.max(b.freeze, lastBlow)
  return winner
}

/** Late in the knockout the winner strikes a pose. */
export function celebrate(b: Bout, phaseTick: number, winner: Winner) {
  if (winner === -1 || phaseTick < victoryAt) return
  const f = b.f[winner]
  if (!airborne(f) && (free(f) || !moveOf(f))) {
    settle(f, "victory")
    f.vx = 0
  }
}

/** The next round is coming: whoever lies in pieces begins to gather them. */
export function gather(b: Bout) {
  b.shots = []
  for (const f of b.f) {
    if (f.action === "broken") begin(f, "whole")
    else settle(f, "idle")
    f.y = 0
    f.vx = 0
    f.vy = 0
    f.stun = 0
    f.fracture = 0
    f.combo = 0
    f.comboDamage = 0
  }
}

/** The pieces find each other again, and the winner walks back to the mark. */
export function reassemble(b: Bout, phaseTick: number) {
  for (const seat of seats) {
    const f = b.f[seat]
    f.frame++
    const left = post(seat) - f.x
    const ticks = rebuild.walked - phaseTick
    f.vx = ticks > 0 ? left / ticks : 0
    f.x = ticks > 0 ? f.x + f.vx : post(seat)
    if (f.action !== "whole") {
      const walking = Math.abs(left) > 0.02 && ticks > 0
      settle(f, walking ? "walk" : "idle")
      f.facing = walking ? left > 0 ? 1 : -1 : seat === 0 ? 1 : -1
    } else if (phaseTick === rebuild.walked) {
      f.facing = seat === 0 ? 1 : -1
    }
    const { from, to } = rebuild
    if (phaseTick < from) continue
    const rest = Math.max(1, to - phaseTick)
    f.health += Math.ceil((maxHealth - f.health) / rest)
    if (phaseTick % 5 === 0) gild(f, 1, b.tick)
  }
}

/** Nobody runs out of anything in training. */
export function refill(b: Bout) {
  for (const f of b.f) {
    f.gold = Math.min(maxGold, f.gold + 2)
    if (f.calm < quiet) continue
    f.health = Math.min(maxHealth, f.health + 25)
    f.fracture = Math.min(f.fracture, maxHealth - f.health)
    if (f.calm % 6 === 0) gild(f, 1, b.tick)
  }
}

/** What follows a phase that has run its time. */
export function after(phase: Phase, wins: readonly [number, number]): Phase {
  switch (phase) {
    case "enter":
    case "whole":
      return "ready"
    case "ready":
    case "fight":
      return "fight"
    case "broken":
      return Math.max(...wins) >= roundsToWin ? "over" : "whole"
    case "over":
      return "over"
    default:
      return phase satisfies never
  }
}
