import { airborne, guarding, helpless, moveOf } from "../bout.ts"
import { Bit } from "../controls.ts"
import { bar } from "../model.ts"
import { moves, moveTicks } from "../moves.ts"
import { busy, clearing, guardFor, guess, meeting, plan, string, type Sight } from "./mind.ts"
import type { Route } from "./routes.ts"

/** The best string for somebody who cannot defend. */
export function punishment({ me, foe, skill, roll }: Sight): Route {
  if (me.gold >= 3 * bar && (foe.health < 420 || roll() < 0.35)) return roll() < 0.5 ? "palmArt" : "jabsArt"
  if (skill.routes === 0) return roll() < 0.5 ? "jabs" : "palm"
  const luck = roll()
  if (skill.routes === 1) return luck < 0.4 ? "jabsRush" : luck < 0.7 ? "palmRush" : "launchRise"
  return luck < 0.35 ? "launchAir" : luck < 0.6 ? "jabsLaunch" : luck < 0.8 ? "jabsRush" : "palmRush"
}

/** The answer to somebody who fights from afar. */
function close(s: Sight): boolean {
  if (s.roll() > s.skill.air) return false
  plan(s, "dash", s.me.stun + 30)
  return true
}

/** A guard that held is a chance: strike while the opponent is still recovering, or close in on whoever is far away. */
function counter(s: Sight): boolean {
  const { me, foe, skill, roll, gap, noticed } = s
  const move = noticed ? moveOf(foe) : undefined
  if (gap > 1.7) return close(s)
  if (!move || move.shot && gap > 1.4) return false
  const open = moveTicks(move) - foe.frame - me.stun
  if (open < 7 || roll() > skill.punish) return false
  string(s, open > 16 ? punishment(s) : "jabs", me.stun + open)
  return true
}

/** What has just happened to its own body. Returns true if that settles what to do. */
export function feel(s: Sight): boolean {
  const { me, mind, skill, roll, foe, gap } = s
  if (me.turn === mind.felt) return false
  if (guarding(me)) {
    mind.felt = me.turn
    if (counter(s)) return true
    plan(s, "cover", me.stun + 6 + Math.floor(roll() * 16), roll() < skill.height ? guardFor(s, guess(s)) : guess(s))
    return true
  }
  if (!helpless(me)) return false
  mind.felt = me.turn
  if (me.action === "held") plan(s, roll() < skill.tech ? "tech" : "wait", 60)
  else if (me.action === "down") {
    const luck = roll()
    if (luck < skill.reversal && gap < 1.8) string(s, roll() < 0.6 ? "rise" : "jab", 60)
    else if (luck < skill.reversal * 1.4 && !airborne(foe)) string(s, "grab", 60)
    else plan(s, "cover", 60 + Math.floor(roll() * 24), guess(s) | (roll() < 0.35 ? Bit.Up : 0))
  } else if (airborne(me) || gap < 1.7 || !close(s)) plan(s, "cover", me.stun + 8 + Math.floor(roll() * 12), guess(s))
  return true
}

function incoming(s: Sight): boolean {
  const { me, mind, skill, roll, shot } = s
  if (!shot || shot.id === mind.shot) return false
  mind.shot = shot.id
  const ticks = Math.floor(Math.abs(shot.x - me.x) / Math.abs(shot.vx)) + 8
  const luck = roll()
  if (luck < skill.parry * 0.7) plan(s, "catch", ticks)
  else if (luck < skill.parry * 0.7 + skill.air * 0.55 && meeting(s, shot) > clearing - 2) plan(s, "hurdle", ticks)
  // It takes so long to arrive that there is time for a second thought.
  else if (roll() < skill.guard || roll() < skill.guard) plan(s, "brace", ticks, guardForShot(s))
  else return false
  return true
}
const guardForShot = ({ foe }: Sight) => moves[foe.look].wave.guard === "crouch" ? Bit.Down : 0

/** React once to each thing the opponent does, if it was seen in time. Returns true if that settles what to do. */
export function notice(s: Sight): boolean {
  const { me, foe, mind, skill, roll, gap, noticed, shot } = s
  if (busy(me)) return false
  if (incoming(s)) return true
  // Whoever threw it is open, but the projectile arrives first.
  if (shot && gap > 1.4) return false
  if (!noticed || foe.turn === mind.seen) return false
  // A string already under way is not dropped for every twitch.
  if (mind.plan === "string" && mind.step > 0) return false
  mind.seen = foe.turn
  const { action } = foe
  if (action === "stagger") {
    if (gap > 2 || roll() > skill.punish + 0.3) return false
    string(s, punishment(s), 30)
    return true
  }
  if (action === "mend") {
    if (roll() > skill.punish) return false
    if (gap > 2.2) plan(s, "dash", 30)
    else string(s, roll() < 0.5 ? "launchAir" : "palmRush", 40)
    return true
  }
  if (action === "launched") return false
  if (airborne(foe) || action === "jump") {
    if (gap > 2.5) return false
    const luck = roll()
    if (luck < skill.air) string(s, luck < skill.air * 0.3 ? "rise" : "launch", 26)
    else if (roll() < skill.guard) plan(s, "cover", 26, 0)
    else return false
    return true
  }
  const move = moveOf(foe)
  if (!move) return false
  const left = move.startup - foe.frame
  const danger = move.box.x + move.box.w / 2 + 0.3 + (move.step?.distance ?? 0)
  if (left > 0 && !move.shot && gap < danger) {
    const luck = roll()
    if (left > 3 && luck < skill.parry) plan(s, "catch", left + 10)
    else if (luck < skill.parry + skill.guard) plan(s, "cover", left + move.active + 6, guardFor(s, guess(s)))
    else return false
    return true
  }
  const open = moveTicks(move) - foe.frame
  if (foe.frame < move.startup + move.active || open <= 6 || gap >= 2 || roll() >= skill.punish) return false
  string(s, open > 14 ? punishment(s) : "jabs", 16)
  return true
}
