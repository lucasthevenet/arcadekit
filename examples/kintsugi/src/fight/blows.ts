import {
  airborne, attackOf, begin, free, guarding, helpless, impact, moveOf, other, sideOf, type Body, type Bout
} from "./bout.ts"
import { armoured, hitAt, hurtBoxes, overlap, reachBox, type Box } from "./boxes.ts"
import { Bit, held } from "./controls.ts"
import { parrying } from "./mend.ts"
import {
  maxCombo, maxGold, maxHealth, maxWounds, type impactNotes, type Look, type Shot, type Wound, type Zone
} from "./model.ts"
import { moves, type Move, type MoveId } from "./moves.ts"

/** Each hit of a combo does this share of its damage. */
const ladder = [1, 0.92, 0.76, 0.62, 0.5, 0.4, 0.33, 0.27, 0.23, 0.2] as const
/** An Art is never worth less than this, however late it comes in a combo. */
const artFloor = 0.45
const seamPower = 0.06
/** The share of lost health that mending can still bring back. */
const mendable = 0.35
const parryGold = 25
const staggerTicks = 38
/** Below this a guard opens more of the lost health to mending. */
const frail = 0.35 * maxHealth
const girth = 0.2

export interface Blow {
  readonly by: Look
  readonly id: MoveId
  readonly move: Move
  /** Which hit of the move this is, and whether it is the last. */
  readonly index: number
  readonly last: boolean
  readonly at: { readonly x: number; readonly y: number }
  readonly zone: Zone
  readonly toward: 1 | -1
  readonly answer: "hit" | "block" | "parry" | "armour"
  readonly note: (typeof impactNotes)[number] | undefined
  readonly shot: Shot | undefined
}

const opposite = (side: 1 | -1): 1 | -1 => side === 1 ? -1 : 1

/** Would this fighter's guard catch the move? Holding away is enough, but the height has to be right. */
export function guards(f: Body, pad: number, move: Move, toward: 1 | -1): boolean {
  if (airborne(f) || !(guarding(f) || free(f)) || move.guard === "none") return false
  if (!guarding(f) && !held(pad, toward === 1 ? Bit.Right : Bit.Left)) return false
  const crouching = held(pad, Bit.Down)
  return move.guard === "any" || move.guard === (crouching ? "crouch" : "stand")
}

/** How the victim meets a blow, judged before any blow of this tick has been felt. */
function answer(b: Bout, victim: Look, move: Move, toward: 1 | -1): Pick<Blow, "answer" | "note"> {
  const v = b.f[victim]
  if (parrying(v)) return { answer: "parry", note: undefined }
  if (guards(v, b.pads[victim], move, toward)) return { answer: "block", note: undefined }
  if (armoured(v)) return { answer: "armour", note: "armour" }
  if (v.action === "mend") return { answer: "hit", note: "counter" }
  const own = moveOf(v)
  if (!own) return { answer: "hit", note: undefined }
  return { answer: "hit", note: v.frame < own.startup + own.active ? "counter" : "punish" }
}

/** Where a box meets a body: on the side the blow comes from, not in the middle of the body. */
function touch(b: Bout, victim: Look, box: Box, toward: 1 | -1): Pick<Blow, "at" | "zone"> | undefined {
  const v = b.f[victim]
  let found: Pick<Blow, "at" | "zone"> | undefined
  let near = Infinity
  for (const hurt of hurtBoxes(v)) {
    const at = overlap(box, hurt)
    if (!at) continue
    const off = Math.max(0, Math.abs(hurt.y - box.y) - hurt.h / 2)
    if (off >= near) continue
    near = off
    const front = v.x - toward * girth
    found = { zone: hurt.zone, at: { x: (at.x - front) * toward > 0 ? front : at.x, y: at.y } }
  }
  return found
}

/** What a fighter's own body strikes on this tick, if anything. */
export function swing(b: Bout, by: Look): Blow | undefined {
  const a = b.f[by]
  const id = attackOf(a)
  if (!id || id === "grab") return undefined
  const move = moves[a.look][id]
  const index = hitAt(move, a.frame)
  if (index < a.hits) return undefined
  const victim = other(by)
  const v = b.f[victim]
  const toward = sideOf(a, v)
  const last = index === (move.repeat?.times ?? 0)
  const common = { by, id, move, index, last, toward, shot: undefined }
  // Whoever is caught in an Art takes all of it.
  if (a.action === "art" && a.contact === "hit") {
    const zone = index % 3 === 0 ? "body" : index % 3 === 1 ? "head" : "legs"
    const y = v.y + (zone === "body" ? 1.2 : zone === "head" ? 1.62 : 0.6)
    return { ...common, zone, at: { x: v.x - toward * girth, y }, answer: "hit", note: undefined }
  }
  const met = touch(b, victim, reachBox(a, move), toward)
  return met && { ...common, ...met, ...answer(b, victim, move, toward) }
}

/** What a projectile strikes on this tick, if anything. */
export function burn(b: Bout, shot: Shot, box: Box): Blow | undefined {
  const move = moves[b.f[shot.owner].look].wave
  const victim = other(shot.owner)
  const toward = shot.vx > 0 ? 1 : -1
  const met = touch(b, victim, box, toward)
  if (!met) return undefined
  const how = answer(b, victim, move, toward)
  return { by: shot.owner, id: "wave", move, index: 0, last: true, toward, shot, ...met, ...how }
}

/** Take health. New damage destroys what an older wound left to mend, and leaves its own share. */
export function harm(b: Bout, v: Body, damage: number, mercy: boolean) {
  const floor = mercy || b.props.training ? 1 : 0
  const lost = Math.min(damage, v.health - floor)
  const fresh = Math.floor(v.comboDamage * mendable)
  const old = Math.max(0, v.fracture - fresh - damage)
  v.comboDamage += Math.max(0, lost)
  v.health -= Math.max(0, lost)
  v.fracture = Math.min(maxHealth - v.health, old + Math.floor(v.comboDamage * mendable))
}

/** Crack the glaze. When there is no room left, the oldest open hairline makes way, or else the oldest scar. */
export function crack(b: Bout, v: Body, zone: Zone, size: Wound["size"]) {
  const wound: Wound = { id: b.serial++, zone, size, at: b.tick, mended: -1 }
  if (v.wounds.length < maxWounds) {
    v.wounds = [...v.wounds, wound]
    return
  }
  const hairline = v.wounds.findIndex(old => old.size === 1 && old.mended < 0)
  const scar = v.wounds.findIndex(old => old.mended >= 0)
  const gone = hairline >= 0 ? hairline : Math.max(0, scar)
  v.wounds = [...v.wounds.slice(0, gone), ...v.wounds.slice(gone + 1), wound]
}

export const earn = (f: Body, gold: number) => {
  f.gold = Math.min(maxGold, f.gold + Math.round(gold))
}
const share = (a: Body, count: number) =>
  ladder[Math.max(0, Math.min(count, ladder.length - 1))]! * (1 + seamPower * a.seams)
export const power = (a: Body, damage: number, count: number) => Math.max(1, Math.round(damage * share(a, count)))

/** The attacker learns that its move has met something. */
function mark(a: Body, blow: Blow, contact: "hit" | "blocked") {
  if (a.action !== blow.id) return
  a.hits = blow.index + 1
  if (a.contact !== "hit") a.contact = contact
}

export function land(b: Bout, blow: Blow) {
  switch (blow.answer) {
    case "hit":
      return hurt(b, blow)
    case "block":
      return stopped(b, blow)
    case "parry":
      return parried(b, blow)
    case "armour":
      return shrugged(b, blow)
    default:
      return blow.answer satisfies never
  }
}

function hurt(b: Bout, blow: Blow) {
  const { move, note, toward, zone, id } = blow
  const a = b.f[blow.by]
  const v = b.f[other(blow.by)]
  const art = id === "art"
  if (!helpless(v)) {
    v.combo = 0
    v.comboDamage = 0
  }
  const count = v.combo
  const aloft = airborne(v) || v.action === "launched"
  const counter = note === "counter"
  const weak = blow.shot && blow.shot.strength < move.shot!.strength ? 0.6 : 1
  const scaled = move.damage * weak * (counter ? 1.2 : note === "punish" ? 1.1 : 1)
  // The hits of an Art do not wear each other down, only what came before them does.
  const damage = art
    ? Math.max(power(a, scaled, count - blow.index), power(a, scaled * artFloor, 0))
    : power(a, scaled, count)
  harm(b, v, damage, art && !blow.last)
  const strength = art && !blow.last ? 1 : move.strength
  crack(b, v, zone, damage >= 95 && strength < 3 ? strength === 1 ? 2 : 3 : strength)
  mark(a, blow, "hit")
  earn(a, move.gold * (count < 4 ? 1 : 0.5))
  earn(v, damage / 18)
  v.combo = count + 1

  const stun = Math.max(4, move.hitstun + (counter ? 8 : note === "punish" ? 4 : 0) - Math.max(0, count - 2) * 2)
  const push = (move.push + count * 0.002) * toward
  const { vx } = v
  const wear = Math.max(0.35, 1 - count * 0.08)
  const lifts = move.launch && (aloft || a.y === 0 || id === "rise")
  if (art && !blow.last) {
    begin(v, zone === "legs" ? "hurtLow" : "hurtHigh")
    v.stun = move.hitstun
    v.vx = 0
    v.vy = 0
  } else if (lifts || move.fells || aloft || v.combo >= maxCombo) {
    begin(v, "launched")
    const launch = lifts ? move.launch! : art ? { vx: 0.055, vy: 0.125 } : { vx: move.push * 0.9, vy: 0.07 }
    v.vx = launch.vx * toward
    // A body that is already high is not thrown out of the picture.
    v.vy = launch.vy * wear * (1 - Math.min(0.5, v.y * 0.28))
  } else {
    const crushed = move.strength === 3 || counter && move.strength > 1
    begin(v, crushed ? "stagger" : zone === "legs" || blow.at.y < 1 ? "hurtLow" : "hurtHigh")
    v.stun = stun
    v.vx = Math.abs(push) > Math.abs(vx) || vx * push < 0 ? push : vx
  }
  v.facing = opposite(toward)
  b.freeze = Math.max(b.freeze, art && blow.last ? 22 : move.freeze + (counter ? 5 : 0))
  impact(b, {
    kind: strength === 1 ? "hit" : "heavy", ...blow.at, toward, by: blow.by,
    strength: Math.min(4, strength + (counter || art && blow.last ? 1 : 0)),
    ...(note && { note })
  })
}

function stopped(b: Bout, blow: Blow) {
  const { move, toward } = blow
  const a = b.f[blow.by]
  const seat = other(blow.by)
  const v = b.f[seat]
  begin(v, held(b.pads[seat], Bit.Down) ? "crouchBlock" : "block")
  v.stun = move.blockstun
  v.vx = move.push * 1.15 * toward
  v.facing = opposite(toward)
  v.combo = 0
  v.comboDamage = 0
  if (v.health < frail) v.fracture = Math.min(maxHealth - v.health, v.fracture + Math.ceil(move.damage * 0.15))
  mark(a, blow, "blocked")
  earn(a, move.gold / 3)
  b.freeze = Math.max(b.freeze, Math.ceil(move.freeze * 0.65))
  impact(b, { kind: "block", ...blow.at, toward, strength: move.strength, by: blow.by })
}

function parried(b: Bout, blow: Blow) {
  const a = b.f[blow.by]
  const seat = other(blow.by)
  const v = b.f[seat]
  begin(v, "parry")
  v.facing = opposite(blow.toward)
  earn(v, parryGold)
  if (!blow.shot) {
    const aloft = airborne(a)
    a.combo = 0
    a.comboDamage = 0
    begin(a, aloft ? "launched" : "stagger")
    a.stun = aloft ? 0 : staggerTicks
    a.vx = -blow.toward * (aloft ? 0.02 : 0.045)
    a.vy = aloft ? 0.06 : 0
  }
  b.freeze = Math.max(b.freeze, 15)
  impact(b, { kind: "parry", ...blow.at, toward: opposite(blow.toward), strength: 3, by: seat })
}

function shrugged(b: Bout, blow: Blow) {
  const { move } = blow
  const a = b.f[blow.by]
  const v = b.f[other(blow.by)]
  v.absorbed++
  v.combo = 0
  v.comboDamage = 0
  harm(b, v, power(a, move.damage * 0.6, 0), false)
  crack(b, v, blow.zone, 1)
  mark(a, blow, "hit")
  earn(a, move.gold)
  b.freeze = Math.max(b.freeze, move.freeze)
  impact(b, {
    kind: move.strength === 1 ? "hit" : "heavy", ...blow.at, toward: blow.toward, strength: move.strength, by: blow.by,
    note: "armour"
  })
}
