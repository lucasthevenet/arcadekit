import type { Pad } from "./controls.ts"
import {
  arena, maxImpacts, type Action, type DuelProps, type Fighter, type Impact, type Look, type Shot, type Stance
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
export const opposite = (side: 1 | -1): 1 | -1 => side === 1 ? -1 : 1
export const seats = [0, 1] as const

/** Begin an action, even if it is the one already going on. */
export function begin(f: Body, action: Action) {
  f.action = action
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

/** The attack going on. */
export const attackOf = (f: Fighter): MoveId | undefined => isMove(f.action) ? f.action : undefined
export function moveOf(f: Fighter): Move | undefined {
  const id = attackOf(f)
  return id && moves[f.look][id]
}
export const airborne = (f: Fighter) => f.y > 0
/** The side of the opponent. Two fighters at the same spot keep looking the way they did. */
export const sideOf = (f: Fighter, foe: Fighter): 1 | -1 => foe.x > f.x ? 1 : foe.x < f.x ? -1 : f.facing

/**
 * A `free` fighter may do anything, a `busy` one has something to finish first. A `helpless` one has been struck,
 * floored or thrown and can only wait. Whatever strikes it now adds to the combo.
 */
const freedom: Readonly<Record<Stance, "free" | "busy" | "helpless">> = {
  idle: "free", walk: "free", crouch: "free", land: "free", block: "free", crouchBlock: "free", parry: "free",
  enter: "busy", jump: "busy", dash: "busy", backdash: "busy", mend: "busy", wake: "busy", whole: "busy",
  victory: "busy",
  hurtHigh: "helpless", hurtLow: "helpless", stagger: "helpless", launched: "helpless", down: "helpless",
  held: "helpless", broken: "helpless"
}
export const free = ({ action, stun }: Fighter) => stun === 0 && !isMove(action) && freedom[action] === "free"
export const helpless = ({ action }: Fighter) => !isMove(action) && freedom[action] === "helpless"
export const guarding = (f: Fighter) => f.stun > 0 && (f.action === "block" || f.action === "crouchBlock")

type Mark = Omit<Impact, "id" | "tick">
/** Note something worth seeing or hearing. The oldest is forgotten when there are too many. */
export function impact(b: Bout, mark: Mark) {
  const kept = b.impacts.length < maxImpacts ? b.impacts : b.impacts.slice(1)
  b.impacts = [...kept, { ...mark, x: mark.x + 0, id: b.serial++, tick: b.tick }]
}

export const clamp = (low: number, high: number, n: number) => n < low ? low : n > high ? high : n
export const within = (x: number) => clamp(-arena.half, arena.half, x)
