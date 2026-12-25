import {
  airborne, begin, free, guarding, helpless, impact, moveOf, opposite, other, settle, sideOf, type Body, type Bout
} from "./bout.ts"
import { reachBox } from "./boxes.ts"
import { command, forget, type Command } from "./commands.ts"
import { Bit, held } from "./controls.ts"
import { pour } from "./mend.ts"
import { freezes, type Look } from "./model.ts"
import { gaits, isMove, moves, moveTicks, prejump, wakeTicks } from "./moves.ts"
import { loose } from "./shots.ts"

/** A dash may turn into anything else from this frame on. */
const dashCancel = 7
const parryPose = 22
/** A jump that resumes after an air attack is on its way down. */
const falling = 30

const direction = (pad: number) => Number(held(pad, Bit.Right)) - Number(held(pad, Bit.Left))

/** An attack is on its way and close, so holding away raises the guard instead of walking off. */
export function threatened(b: Bout, seat: Look): boolean {
  const f = b.f[seat]
  const foe = b.f[other(seat)]
  const move = moveOf(foe)
  if (move && !move.shot && move.guard !== "none" && foe.frame < move.startup + move.active) {
    const box = reachBox(foe, move)
    const reach = Math.abs(box.x - foe.x) + box.w / 2 + (move.step?.distance ?? 0)
    if (Math.abs(f.x - foe.x) < reach + 0.7) return true
  }
  return b.shots.some(shot => shot.owner !== seat && Math.abs(shot.x - f.x) < 1.3 && (f.x - shot.x) * shot.vx > 0)
}

/** Decide what one fighter does on this tick: go on, or begin something its hands ask for. */
export function act(b: Bout, seat: Look, threat: boolean) {
  const f = b.f[seat]
  const ended = f.stun === 1
  f.frame++
  if (f.stun > 0) f.stun--
  if (ended && f.action !== "down") recover(f)
  else proceed(b, seat)
  f.calm = helpless(f) || guarding(f) || f.action === "wake" ? 0 : f.calm + 1
  if (free(f) || f.action === "dash" && f.frame >= dashCancel) stand(b, seat, threat)
  else if (f.contact !== "none") cancel(b, seat)
  else if (f.action === "jump" && airborne(f) && f.air > 0 && take(b, seat)) f.air--
}

/** Let the current action run its course. */
function proceed(b: Bout, seat: Look) {
  const f = b.f[seat]
  const { action } = f
  if (isMove(action)) return strike(b, seat)
  const gait = gaits[f.look]
  switch (action) {
    case "down":
      // Holding Up gets back on the feet early.
      if (f.stun === 0 || f.stun < 14 && held(b.pads[seat], Bit.Up)) begin(f, "wake")
      return
    case "wake":
      if (f.frame >= wakeTicks) recover(f)
      return
    case "jump":
      if (f.y > 0 || f.frame !== prejump) return
      f.vx ||= direction(b.pads[seat]) * gait.leap
      f.vy = gait.jump
      return
    case "dash":
    case "backdash": {
      const back = action === "backdash"
      const ticks = back ? gait.backdashTicks : gait.dashTicks
      if (f.frame >= ticks) return recover(f)
      const spent = f.frame / ticks
      f.vx = (back ? -gait.backdash : gait.dash) * f.facing * (1 - spent * spent)
      return
    }
    case "parry":
      f.vx = 0
      if (f.frame >= parryPose) recover(f)
      return
    case "mend":
      return pour(b, seat)
    // Nothing happens in these until the stun, the hands or the phase of the round ends them.
    case "idle":
    case "walk":
    case "crouch":
    case "land":
    case "block":
    case "crouchBlock":
    case "hurtHigh":
    case "hurtLow":
    case "stagger":
    case "launched":
    case "held":
    case "broken":
    case "enter":
    case "whole":
    case "victory":
      return
    default:
      return action satisfies never
  }
}

function recover(f: Body) {
  begin(f, "idle")
  f.combo = 0
  f.comboDamage = 0
  f.vx = 0
}

/** Carry an attack through its frames. */
function strike(b: Bout, seat: Look) {
  const f = b.f[seat]
  const move = moveOf(f)!
  const { startup, active, step, leap } = move
  if (airborne(f) || f.vy > 0) {
    if (f.action === "dive" && f.frame < startup) {
      f.vx *= 0.75
      f.vy *= 0.75
    }
    // The dive goes on until it meets the water.
    if (f.action === "dive" && f.frame >= startup + active) f.frame = startup + active - 1
  } else {
    f.vx = step && f.frame >= step.from && f.frame < step.to ? f.facing * step.distance / (step.to - step.from) : 0
  }
  if (leap && f.frame === leap.at) {
    f.vx = f.facing * leap.vx
    f.vy = leap.vy
  }
  if (move.shot && f.frame === startup) loose(b, seat, move.shot)
  if (f.frame < moveTicks(move)) return
  if (!airborne(f)) return recover(f)
  begin(f, "jump")
  f.frame = falling
}

/** What a fighter with both feet on the ground and nothing to finish does. */
function stand(b: Bout, seat: Look, threat: boolean) {
  const f = b.f[seat]
  const pad = b.pads[seat]
  const side = sideOf(f, b.f[other(seat)])
  if (f.action !== "dash") f.facing = side
  if (take(b, seat)) return
  const gait = gaits[f.look]
  const way = direction(pad)
  if (held(pad, Bit.Up)) {
    begin(f, "jump")
    f.vx = way * gait.leap
    f.air = 1
    return
  }
  const away = way === -side
  if (f.action === "dash" && !away) return
  if (f.action === "parry" && way === 0 && !held(pad, Bit.Down)) return
  f.vx = 0
  if (held(pad, Bit.Down)) return settle(f, away && threat ? "crouchBlock" : "crouch")
  if (away && threat) return settle(f, "block")
  if (way === 0) return settle(f, "idle")
  f.vx = way * (away ? gait.back : gait.walk)
  settle(f, "walk")
}

/** What the remembered button asks for. Nobody has two projectiles in the air. */
function wish(b: Bout, seat: Look): Command | undefined {
  const wanted = command(b.f[seat], b.f[other(seat)])
  return wanted === "wave" && b.shots.some(shot => shot.owner === seat) ? undefined : wanted
}

function take(b: Bout, seat: Look): boolean {
  const wanted = wish(b, seat)
  if (wanted === undefined) return false
  perform(b, seat, wanted)
  return true
}

function cancel(b: Bout, seat: Look) {
  const f = b.f[seat]
  const move = moveOf(f)
  if (!move) return
  const pad = b.pads[seat]
  if (move.jumps && f.contact === "hit" && held(pad, Bit.Up)) {
    const side = f.facing
    begin(f, "jump")
    f.vx = (direction(pad) || side) * gaits[f.look].leap
    f.air = 1
    return
  }
  const wanted = wish(b, seat)
  if (wanted !== undefined && isMove(wanted) && move.cancel.includes(wanted)) perform(b, seat, wanted)
}

function perform(b: Bout, seat: Look, wanted: Command) {
  const f = b.f[seat]
  if (!airborne(f)) {
    f.facing = sideOf(f, b.f[other(seat)])
    f.vx = 0
  }
  forget(f)
  begin(f, wanted)
  if (wanted === "dash" || wanted === "backdash") {
    const toward = wanted === "dash" ? f.facing : opposite(f.facing)
    return impact(b, { kind: "dash", x: f.x, y: 0, toward, strength: 1, by: seat })
  }
  if (!isMove(wanted)) return
  f.gold -= moves[f.look][wanted].cost
  if (wanted !== "art") return
  b.freeze = freezes.art
  impact(b, { kind: "art", x: f.x, y: 1.3, toward: f.facing, strength: 4, by: seat })
}
