import type { Pad } from "./controls.ts"
import {
  arena, maxImpacts, type Action, type DuelProps, type Fighter, type Impact, type Look, type Shot
} from "./model.ts"
import { isMove, moves, type Move, type MoveId } from "./moves.ts"

/** A fighter while a tick is being worked out. Its nested values are replaced, never changed. */
export type Body = { -readonly [K in keyof Fighter]: Fighter[K] }

/** One tick of the fight in progress: the last state, copied so that the steps of the tick can write to it. */
export interface Bout {
  readonly props: DuelProps
  readonly pads: readonly [Pad, Pad]
  readonly f: readonly [Body, Body]
  tick: number
  freeze: number
  serial: number
  shots: readonly Shot[]
  impacts: readonly Impact[]
}

export const other = (seat: Look): Look => seat === 0 ? 1 : 0
export const seats = [0, 1] as const

/** Begin an action, even if it is the one already going on. */
export function begin(f: Body, action: Action) {
  f.action = action
  f.waking = false
  f.frame = 0
  f.turn++
  f.stun = 0
  f.contact = "none"
  f.hits = 0
  f.absorbed = 0
}
/** Go on with a stance, or begin it. */
export function settle(f: Body, action: Action) {
  if (f.action !== action) begin(f, action)
}

/** The attack going on. Getting up is none, although it shares a name with one. */
export const attackOf = (f: Fighter): MoveId | undefined => !f.waking && isMove(f.action) ? f.action : undefined
export function moveOf(f: Fighter): Move | undefined {
  const id = attackOf(f)
  return id && moves[f.look][id]
}
export const airborne = (f: Fighter) => f.y > 0
/** The side of the opponent. Two fighters at the same spot keep looking the way they did. */
export const sideOf = (f: Fighter, foe: Fighter): 1 | -1 => foe.x > f.x ? 1 : foe.x < f.x ? -1 : f.facing

export const free = (f: Fighter) => {
  if (f.stun > 0) return false
  switch (f.action) {
    case "idle":
    case "walk":
    case "crouch":
    case "block":
    case "crouchBlock":
    case "parry":
    case "land":
      return true
    default:
      return false
  }
}
/** Struck, floored or thrown: a fighter who can only wait, and whose combo is still counted. */
export const helpless = (f: Fighter) => {
  switch (f.action) {
    case "hurtHigh":
    case "hurtLow":
    case "stagger":
    case "launched":
    case "down":
    case "held":
    case "broken":
      return true
    default:
      return false
  }
}
export const guarding = (f: Fighter) => f.stun > 0 && (f.action === "block" || f.action === "crouchBlock")

export type Mark = Omit<Impact, "id" | "tick">
/** Note something worth seeing or hearing. The oldest is forgotten when there are too many. */
export function impact(b: Bout, mark: Mark) {
  const kept = b.impacts.length < maxImpacts ? b.impacts : b.impacts.slice(1)
  b.impacts = [...kept, { ...mark, x: mark.x + 0, id: b.serial++, tick: b.tick }]
}

export const clamp = (low: number, high: number, n: number) => n < low ? low : n > high ? high : n
export const within = (x: number) => clamp(-arena.half, arena.half, x)
