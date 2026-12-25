import { moveOf } from "./bout.ts"
import { arena, maxCombo, type Fighter, type Shot, type Zone } from "./model.ts"
import { gaits, isMove, moves, type Move } from "./moves.ts"

/** A rectangle in the world. x and y are its centre. */
export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
interface HurtBox extends Box {
  readonly zone: Zone
}

/** Half the width of the body that can be struck. */
const girth = [0.23, 0.29] as const
/** How much of its height a crouching fighter keeps, and how far a jumping one pulls up the legs. */
const crouched = 0.74
const tucked = 0.32
/** Feet this high pass over a standing opponent. */
export const clears = 0.9

const inside = (span: { readonly from: number; readonly to: number } | undefined, frame: number) =>
  span !== undefined && frame >= span.from && frame < span.to

/** Which hit of the move is out on this frame, counted from 0, or -1. */
export function hitAt(move: Move, frame: number): number {
  const since = frame - move.startup
  if (since < 0 || since >= move.active || move.shot) return -1
  return move.repeat ? Math.min(move.repeat.times, Math.floor(since / move.repeat.every)) : 0
}
export const armoured = (f: Fighter) =>
  f.absorbed === 0 && inside(moveOf(f)?.armour, f.frame)

/** Nothing can strike or throw this fighter now. */
export function untouchable(f: Fighter): boolean {
  const { action } = f
  if (isMove(action)) {
    // Whoever has caught somebody finishes the throw or the Art in peace.
    const caught = f.contact === "hit" && (action === "grab" || action === "art")
    return caught || inside(moves[f.look][action].safe, f.frame)
  }
  switch (action) {
    case "down":
    case "wake":
    case "held":
    case "broken":
    case "whole":
    case "enter":
    case "victory":
      return true
    case "backdash":
      return f.frame < 7
    // The hard end of every combo.
    case "launched":
      return f.combo >= maxCombo
    case "idle":
    case "walk":
    case "crouch":
    case "jump":
    case "land":
    case "dash":
    case "block":
    case "crouchBlock":
    case "mend":
    case "parry":
    case "hurtHigh":
    case "hurtLow":
    case "stagger":
      return false
    default:
      return action satisfies never
  }
}

/** Crouching, or striking from a crouch. The launcher ducks under whoever jumps in, until its blow is spent. */
const low = ({ action, frame, look }: Fighter) => {
  const { startup, active } = moves[look].launcher
  return action === "crouch" || action === "crouchBlock" || action === "low" ||
    action === "launcher" && frame < startup + active
}

/** Where a fighter can be struck, from the feet up. Empty while nothing can hit. */
export function hurtBoxes(f: Fighter): readonly HurtBox[] {
  if (untouchable(f)) return []
  const wide = girth[f.look] * 2
  const tall = gaits[f.look].height
  if (f.action === "launched") return [{ x: f.x, y: f.y + 0.5, w: 1.05, h: 0.9, zone: "body" }]
  const aloft = f.y > 0
  const foot = aloft ? f.y + tucked : f.y
  const h = aloft ? tall - tucked - 0.14 : low(f) ? tall * crouched : tall
  const boxes: HurtBox[] = [
    { x: f.x, y: foot + h * 0.21, w: wide, h: h * 0.42, zone: "legs" },
    { x: f.x, y: foot + h * 0.6, w: wide + 0.06, h: h * 0.36, zone: "body" },
    { x: f.x + f.facing * 0.04, y: foot + h * 0.89, w: 0.32, h: h * 0.22, zone: "head" }
  ]
  // An arm or a leg that is out can be struck too, so a missed attack is a risk.
  const move = moveOf(f)
  if (move && !aloft) {
    const { box, startup, active, recovery } = move
    if (f.frame >= startup && f.frame < startup + active + recovery * 0.5 && !move.shot) {
      const reach = (box.x + box.w / 2) * 0.62
      const zone = box.y < tall * 0.42 ? "legs" : "body"
      boxes.push({ x: f.x + f.facing * reach / 2, y: f.y + box.y, w: reach, h: Math.min(0.3, box.h), zone })
    }
  }
  return boxes
}

/** The box a fighter strikes or grabs with on this tick. */
export function hitBox(f: Fighter): Box | undefined {
  const move = moveOf(f)
  return !move || hitAt(move, f.frame) < 0 ? undefined : reachBox(f, move)
}
export const reachBox = (f: Fighter, { box }: Move): Box =>
  ({ x: f.x + f.facing * box.x, y: f.y + box.y, w: box.w, h: box.h })

/** The box that keeps two bodies apart. */
export const bodyBox = (f: Fighter): Box => ({ x: f.x, y: f.y + clears / 2, w: arena.body * 2, h: clears })

/** Sagi's crescent flies at the chest. Tetsu's wave runs along the ground. */
export const shotBox = (shot: Shot, look: 0 | 1): Box =>
  look === 0 ? { x: shot.x, y: shot.y, w: 0.4, h: 0.44 } : { x: shot.x, y: shot.y + 0.06, w: 0.46, h: 0.52 }

/** Where two boxes meet: the middle of what they share, as near as it can be to the height of `a`. */
export function overlap(a: Box, b: Box): { readonly x: number; readonly y: number } | undefined {
  const left = Math.max(a.x - a.w / 2, b.x - b.w / 2)
  const right = Math.min(a.x + a.w / 2, b.x + b.w / 2)
  if (right < left) return undefined
  const low = Math.max(a.y - a.h / 2, b.y - b.h / 2)
  const high = Math.min(a.y + a.h / 2, b.y + b.h / 2)
  return high < low ? undefined : { x: (left + right) / 2, y: Math.max(low, Math.min(high, a.y)) }
}
