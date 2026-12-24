import { airborne, free, moveOf } from "../bout.ts"
import { Bit, type Pad } from "../controls.ts"
import type { DuelState, Fighter, Level, Look, Mind, Shot } from "../model.ts"
import { gaits, moves } from "../moves.ts"
import { Ahead, type Route } from "./routes.ts"
import { skills, type Skill } from "./skill.ts"

export type Draft = { -readonly [K in keyof Mind]: Mind[K] }

/** What the CPU knows on this tick. It never looks at the opponent's hands, only at what a player could have seen. */
export interface Sight {
  readonly me: Fighter
  readonly foe: Fighter
  readonly mind: Draft
  readonly skill: Skill
  readonly roll: () => number
  /** Metres between the two, and the side the opponent is on. */
  readonly gap: number
  readonly side: 1 | -1
  /** The opponent has been doing this for long enough to be noticed. */
  readonly noticed: boolean
  /** A projectile that has been noticed and is coming closer. */
  readonly shot: Shot | undefined
  readonly state: DuelState
  /** What the CPU held on the last tick. */
  readonly last: Pad
}

export function look(state: DuelState, seat: Look, level: Level, roll: () => number): Sight {
  const me = state.fighters[seat]
  const foe = state.fighters[seat === 0 ? 1 : 0]
  const skill = skills[level]
  // Whoever has watched the hands wind up knows that the projectile is coming.
  const told = moves[foe.look].wave.startup
  const coming = (shot: Shot) => shot.owner !== seat && shot.age + told >= skill.delay && (me.x - shot.x) * shot.vx > 0
  return {
    me, foe, skill, roll, state, mind: { ...state.minds[seat] }, last: state.held[seat], gap: Math.abs(foe.x - me.x),
    side: foe.x > me.x ? 1 : foe.x < me.x ? -1 : me.facing, noticed: foe.frame >= skill.delay,
    shot: state.shots.find(coming)
  }
}

export function plan({ mind }: Sight, name: string, ticks: number, hold = 0) {
  mind.plan = name
  mind.ticks = Math.floor(ticks)
  mind.hold = hold
  mind.route = ""
  mind.step = 0
}
/** Play a string of attacks, walking into range first if there is time. */
export function string(s: Sight, route: Route, patience = 40) {
  plan(s, "string", patience, -1)
  s.mind.route = route
  s.mind.felt = s.me.turn
}

export const busy = (f: Fighter) => !free(f) && !(f.action === "dash" && f.frame >= 7)
/** People guard low more often than high, because lows are quicker. */
export const guess = (s: Sight) => s.roll() < 0.62 ? Bit.Down : 0

/** The guard that stops what the opponent is seen doing, or else the one it would have guessed. */
export function guardFor({ foe, noticed }: Sight, otherwise: number): number {
  if (!noticed) return otherwise
  if (airborne(foe) && foe.action !== "launched") return 0
  const guard = moveOf(foe)?.guard
  return guard === "crouch" ? Bit.Down : guard === "stand" ? 0 : otherwise
}

/** A button has to come up before it can go down again. */
export function tap({ last }: Sight, bits: number): number {
  const buttons = bits & ~(Bit.Down | Bit.Up | Bit.Left | Bit.Right | Ahead)
  return (last & buttons) === 0 ? bits : bits & ~buttons
}
/** Ticks until this projectile meets somebody who jumps towards it now. */
export const meeting = ({ me }: Sight, shot: Shot) =>
  Math.abs(shot.x - me.x) / (Math.abs(shot.vx) + gaits[me.look].leap)
/** Ticks before the meeting at which a jump clears every projectile. */
export const clearing = 20
export const away = ({ side }: Sight) => side === 1 ? Bit.Left : Bit.Right
