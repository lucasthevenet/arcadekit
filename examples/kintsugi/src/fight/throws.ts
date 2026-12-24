import { airborne, begin, clamp, helpless, impact, opposite, other, seats, within, type Bout } from "./bout.ts"
import { forget } from "./commands.ts"
import { crack, earn, harm, power } from "./blows.ts"
import { untouchable } from "./boxes.ts"
import { Bit, held } from "./controls.ts"
import { arena, type Look } from "./model.ts"
import { moves, throwing } from "./moves.ts"

/** Ticks after being stunned or getting up during which nobody can be thrown. */
export const mercy = 5
const arm = 0.62

/** A throw reaches somebody with both feet down who is not already reeling. */
export function catches(b: Bout, by: Look): boolean {
  const a = b.f[by]
  if (a.action !== "grab" || a.contact !== "none") return false
  const { startup, active, box } = moves[a.look].grab
  if (a.frame < startup || a.frame >= startup + active) return false
  const v = b.f[other(by)]
  if (airborne(v) || v.action === "jump" || helpless(v) || untouchable(v) || v.stun > 0 || v.calm < mercy) return false
  const ahead = (v.x - a.x) * a.facing
  return ahead > -0.1 && ahead - arena.body <= box.x + box.w / 2
}

export function seize(b: Bout, by: Look) {
  const a = b.f[by]
  const v = b.f[other(by)]
  const move = moves[a.look].grab
  a.contact = "hit"
  a.hits = 1
  a.vx = 0
  // The rest of the throw is timed from the catch.
  a.frame = move.startup + move.active
  begin(v, "held")
  v.facing = opposite(a.facing)
  v.vx = 0
  v.vy = 0
  v.combo = 0
  v.comboDamage = 0
  b.freeze = Math.max(b.freeze, move.freeze)
  impact(b, { kind: "throw", x: (a.x + v.x) / 2, y: 1.25, toward: a.facing, strength: 1, by })
}

/** Both let go and hop back. */
export function part(b: Bout) {
  for (const seat of seats) {
    const f = b.f[seat]
    begin(f, "backdash")
    f.y = 0
    f.vy = 0
    forget(f)
  }
  b.freeze = Math.max(b.freeze, 8)
  impact(b, { kind: "clash", x: (b.f[0].x + b.f[1].x) / 2, y: 1.25, toward: 1, strength: 2, by: 0, note: "tech" })
}

/** Carry whoever is held: up off the feet, then down onto the water in front, or behind if the thrower holds away. */
export function carry(b: Bout) {
  for (const seat of seats) {
    const v = b.f[seat]
    if (v.action !== "held") continue
    const by = other(seat)
    const a = b.f[by]
    const { buffer } = v
    if (v.frame <= throwing.tech && buffer.ticks > 0 && buffer.bit === Bit.Grab) return part(b)
    const done = v.frame / throwing.hold
    const reach = a.facing * arm
    v.x = within(v.x + (a.x + reach - v.x) * 0.35)
    // Against the edge of the lake it is the thrower who makes room.
    if (Math.abs(v.x) === arena.half) a.x += (v.x - reach - a.x) * 0.35
    v.y = done * done * 0.6
    if (v.frame < throwing.hold) continue
    const move = moves[a.look].grab
    const behind = held(b.pads[by], a.facing === 1 ? Bit.Left : Bit.Right)
    if (behind) a.facing = opposite(a.facing)
    const damage = power(a, move.damage, 0)
    v.y = behind ? 1.1 : v.y
    harm(b, v, damage, false)
    crack(b, v, "body", 3)
    earn(a, move.gold)
    earn(v, damage / 18)
    begin(v, "launched")
    v.combo = 1
    v.facing = opposite(a.facing)
    v.vx = a.facing * (behind ? 0.07 : 0.055)
    v.vy = 0.075
    b.freeze = Math.max(b.freeze, 6)
    impact(b, { kind: "heavy", x: v.x, y: v.y + 0.7, toward: a.facing, strength: 3, by })
  }
}

/** Whoever is caught in an Art is drawn to where its blows land. */
export function pin(b: Bout) {
  for (const by of seats) {
    const a = b.f[by]
    const v = b.f[other(by)]
    if (a.action !== "art" || a.contact !== "hit" || (v.action !== "hurtHigh" && v.action !== "hurtLow")) continue
    v.x = within(v.x + clamp(-0.15, 0.15, (a.x + a.facing * 0.95 - v.x) * 0.2))
    v.y = v.y < 0.02 ? 0 : v.y * 0.86
    v.vy = 0
  }
}
