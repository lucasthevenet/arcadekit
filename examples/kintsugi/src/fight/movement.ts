import {
  airborne, begin, helpless, impact, moveOf, other, seats, sideOf, within, type Body, type Bout
} from "./bout.ts"
import { clears } from "./boxes.ts"
import { arena, type Look } from "./model.ts"

/** What is left of a push after each tick on the ground. */
const friction = 0.86
/** Overlapping bodies slide apart at most this fast. */
const shove = 0.11
export const knockdown = 30

const sliding = (f: Body) => f.stun > 0 || helpless(f)

/** Move one fighter by its velocity and return how far the edge of the lake stopped a sliding body. Both feet are down when y is 0. */
export function travel(b: Bout, seat: Look): number {
  const f = b.f[seat]
  if (f.action === "held") return 0
  if (f.action === "jump" && f.y === 0 && f.vy === 0) return 0
  f.x += f.vx
  if (airborne(f) || f.vy > 0) {
    const move = moveOf(f)
    f.y += f.vy
    // A dive hangs in the air before it drops.
    if (f.action !== "dive" || f.frame >= move!.startup) f.vy -= arena.gravity
    if (f.y <= 0) touchDown(b, seat)
  } else if (sliding(f)) {
    f.vx *= friction
  }
  const over = f.x - within(f.x)
  f.x -= over
  return sliding(f) ? over : 0
}

/** A body driven into the edge of the lake cannot give way, so whoever pushed it does. */
export function rebound(b: Bout, spill: readonly [number, number]) {
  const near = Math.abs(b.f[0].x - b.f[1].x) < 1.6
  if (!near) return
  for (const seat of seats) {
    const foe = b.f[other(seat)]
    if (spill[seat] !== 0 && !airborne(foe) && foe.action !== "held") foe.x = within(foe.x - spill[seat])
  }
}

function touchDown(b: Bout, seat: Look) {
  const f = b.f[seat]
  f.y = 0
  f.vy = 0
  const thud = (strength: number) =>
    impact(b, { kind: "land", x: within(f.x), y: 0, toward: f.vx < 0 ? -1 : 1, strength, by: seat })
  switch (f.action) {
    case "launched":
      thud(2)
      f.vx *= 0.4
      begin(f, "down")
      f.stun = knockdown
      return
    case "broken":
      thud(2)
      f.vx *= 0.4
      return
    case "dive": {
      const move = moveOf(f)!
      thud(1)
      f.vx = 0
      f.frame = Math.max(f.frame, move.startup + move.active)
      return
    }
    case "airLight":
    case "airHeavy": {
      const stun = f.contact === "none" ? 6 : 3
      thud(0)
      f.vx = 0
      begin(f, "land")
      f.stun = stun
      return
    }
    case "jump":
      thud(0)
      f.vx = 0
      begin(f, "land")
      f.stun = 2
      return
    default:
      thud(0)
      f.vx = 0
  }
}

/** Keep two bodies out of each other, and within sight of each other. */
export function separate(b: Bout) {
  const [p, q] = b.f
  const solid = p.action !== "held" && q.action !== "held" && p.action !== "broken" && q.action !== "broken" &&
    Math.abs(p.y - q.y) < clears && !(p.action === "launched" && p.y > 0.3) && !(q.action === "launched" && q.y > 0.3)
  const side = sideOf(p, q)
  const gap = Math.abs(q.x - p.x)
  if (solid && gap < arena.body * 2) {
    const push = Math.min(shove, arena.body * 2 - gap)
    const [px, qx] = [p.x, q.x]
    p.x = within(px - side * push / 2)
    q.x = within(qx + side * push / 2)
    // Whatever the edge of the lake refused, the other body takes.
    const left = push - Math.abs(q.x - p.x) + gap
    if (left > 1e-9) {
      if (Math.abs(p.x) === arena.half) q.x = within(q.x + side * left)
      else p.x = within(p.x - side * left)
    }
  }
  const far = Math.abs(q.x - p.x) - arena.apart
  if (far <= 0) return
  for (const seat of seats) {
    const f = b.f[seat]
    const away = seat === 0 ? -side : side
    const leaving = f.vx * away
    const both = (p.vx * -side > 0 ? 1 : 0) + (q.vx * side > 0 ? 1 : 0)
    if (leaving > 0 || both === 0) f.x -= away * far / Math.max(1, both === 0 ? 2 : both)
  }
}
