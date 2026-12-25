import { airborne, free, guarding, helpless, moveOf } from "../bout.ts"
import { Bit } from "../controls.ts"
import { isMove, mending, moves, wakeTicks } from "../moves.ts"
import { mercy } from "../throws.ts"
import { away, busy, clearing, guardFor, guess, meeting, plan, string, tap, type Sight } from "./mind.ts"
import { choose } from "./plans.ts"
import { Ahead, reach, routes, type Step } from "./routes.ts"

/** Turn the plan into the controls held on this tick. */
export function play(s: Sight): number {
  const { me, foe, mind, gap, skill, state, shot } = s
  // The guard stays up for as long as the last blow is felt, whatever comes after it.
  if (guarding(me)) return away(s) | guardFor(s, me.action === "crouchBlock" ? Bit.Down : 0)
  switch (mind.plan) {
    case "string":
      return perform(s)
    case "cover":
      if (mind.hold & Bit.Up && me.action === "down") return Bit.Up
      return away(s) | guardFor(s, mind.hold) & Bit.Down
    case "brace":
      // Keep walking until the projectile is close, then guard.
      return shot && Math.abs(shot.x - me.x) > 1.25 ? Ahead : away(s) | mind.hold
    case "back":
      return away(s)
    case "sway":
      // Drift in and out of range, as if looking for an opening.
      if (s.roll() < 0.05) mind.hold = mind.hold === 0 ? 1 : 0
      return gap < 1.3 || mind.hold === 1 && gap < 3.4 ? away(s) : Ahead
    case "dash":
      if (me.action !== "dash" && gap > 1.5) return free(me) ? tap(s, Ahead | Bit.Dash) : 0
      if (me.action === "dash" && me.frame < 7 && gap > 0.9) return Ahead
      choose(s)
      return mind.plan === "dash" ? Ahead : play(s)
    case "retreat":
      if (me.action === "backdash" || mind.hold !== 0) return away(s)
      mind.hold = 1
      return tap(s, away(s) | Bit.Dash)
    case "leap":
      return leap(s)
    case "hop":
      if (free(me) && mind.hold === 0) return Bit.Up
      mind.hold = 1
      return 0
    case "hurdle":
      if (airborne(me)) {
        mind.plan = "leap"
        mind.hold = 1
        return 0
      }
      return shot && meeting(s, shot) < clearing ? Bit.Up | Ahead : 0
    case "catch":
      return meet(s)
    case "tech": {
      if (me.action !== "held") mind.ticks = 0
      const caught = state.impacts.findLast(impact => impact.kind === "throw")
      return me.action === "held" && caught && state.tick - caught.tick >= skill.delay ? tap(s, Bit.Grab) : 0
    }
    case "mend":
      if (me.action === "mend" && me.stun > 0) mind.ticks = 0
      // Somebody who comes close is worth more attention than the rest of the bar.
      if (
        s.noticed && gap < 1.5 && me.action === "mend" && me.frame < mending.parry + mending.pour - 8 &&
        foe.action !== "down" && foe.action !== "launched"
      ) return 0
      return Bit.Mend
    case "wait":
      return mind.hold
    default:
      return mind.plan satisfies never
  }
}

/** Tap Mend just before the blow arrives and let go. This is about the parry, not the gold. */
function meet(s: Sight): number {
  const { me, foe, noticed, shot } = s
  if (me.action === "mend") return 0
  if (shot) return Math.abs(shot.x - me.x) - 0.45 < Math.abs(shot.vx) * 5 ? tap(s, Bit.Mend) : 0
  const move = noticed ? moveOf(foe) : undefined
  return move && move.startup - foe.frame <= 5 ? tap(s, Bit.Mend) : 0
}

/** Jump in, strike on the way down, and go on from there. */
function leap(s: Sight): number {
  const { me, foe, mind, gap } = s
  if (mind.hold === 0) {
    if (airborne(me)) mind.hold = 1
    return Bit.Up | Ahead
  }
  if (!airborne(me)) {
    if (me.action === "land" || free(me)) {
      if (helpless(foe) && foe.action !== "down" && gap < 1.4) string(s, "landed", 14)
      else mind.ticks = 0
    }
    return 0
  }
  const strikes = me.action === "jump" && me.vy < 0.01 && gap < 1.25 && me.y - foe.y < 1.15
  return strikes ? tap(s, foe.y > 0.3 ? Bit.Light : Bit.Heavy) : 0
}

/** The first blow of a string: walk into range, and let whoever is falling or getting up come to it. */
function approach(s: Sight, first: Step, near: number): number {
  const { me, foe, gap } = s
  if (busy(me)) return me.action === "wake" && me.frame > 14 ? tap(s, first.press) : 0
  if (gap > near) return Ahead
  if (!isMove(first.makes)) return tap(s, first.press)
  const { startup, box } = moves[me.look][first.makes]
  if (foe.action === "down") return 0
  // Nobody can be thrown in the first moments after getting up.
  if (foe.action === "wake" && foe.frame + startup < wakeTicks + (first.makes === "grab" ? mercy : 0)) return 0
  // Nothing on the ground reaches a body that is still too high.
  if (airborne(foe) && foe.y + foe.vy * startup + 0.3 > box.y + box.h / 2) return 0
  return tap(s, first.press)
}

/** Carry out a string: get into range, begin, and go on each time a blow lands. */
function perform(s: Sight): number {
  const { me, foe, mind, gap, skill, roll } = s
  if (!mind.route) return 0
  const steps = routes[mind.route]
  const next = steps[mind.step]
  if (me.turn !== mind.felt && next && me.action === next.makes) {
    mind.felt = me.turn
    mind.step++
    mind.ticks = 60
    return 0
  }
  if (mind.step === 0) return next ? approach(s, next, reach(me, mind.route)) : 0
  const doing = steps[mind.step - 1]!
  if (me.action !== doing.makes) {
    // It was hit, or the string is over.
    mind.ticks = 0
    return 0
  }
  if (!next) return 0
  if (doing.makes === "jump") {
    const ready = airborne(me) && gap < 1.15 && Math.abs(foe.y + 0.1 - me.y) < 0.9
    return ready ? tap(s, next.press) : Ahead | (me.frame < 4 ? Bit.Up : 0)
  }
  if (me.contact === "none") return 0
  if (mind.hold !== mind.step) {
    mind.hold = mind.step
    const stop = me.contact === "blocked" ? skill.confirm * (mind.step === 1 ? 0.5 : 1) : skill.drop
    if (roll() < stop) {
      plan(s, "cover", 14, guess(s))
      return 0
    }
  }
  if (next.makes === "jump") return me.contact === "hit" ? next.press : 0
  return tap(s, next.press)
}
