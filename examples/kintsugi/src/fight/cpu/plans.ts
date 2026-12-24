import { Bit } from "../controls.ts"
import { arena, bar, maxHealth, maxSeams, type Fighter, type Plan, type Route } from "../model.ts"
import { gaits } from "../moves.ts"
import { plan, string, type Sight } from "./mind.ts"
import { punishment } from "./notice.ts"
import { reach } from "./routes.ts"

type Idea = readonly [weight: number, act: () => void]

function pick(roll: () => number, ideas: readonly Idea[]) {
  let total = 0
  for (const [weight] of ideas) total += Math.max(0, weight)
  let left = roll() * total
  for (const [weight, act] of ideas) {
    if (weight <= 0) continue
    left -= weight
    if (left <= 0) return act()
  }
}
const leapLength = ({ look }: Fighter) => gaits[look].leap * 2 * gaits[look].jump / arena.gravity

/** Pick something to do next. Good and bad ideas both have a chance, so nobody can learn it by heart. */
export function choose(s: Sight) {
  const { me, foe, mind, skill, roll, gap } = s
  const { bold, pause, routes } = skill
  const some = (low: number, high: number) => low + Math.floor(roll() * (high - low))
  const go = (route: Route, patience?: number) => () => string(s, route, patience)
  const say = (name: Plan, ticks: number, hold = 0) => () => plan(s, name, ticks, hold)
  const ready = me.gold >= 3 * bar
  const finish = ready && foe.health < 430
  const open = me.wounds.reduce((n, wound) => n + Number(wound.mended < 0), 0)
  // Mending is worth a bar when enough has cracked, and safe when the opponent is far away or on the floor.
  const need = me.gold >= bar && !finish && (me.fracture > 60 || open > 2)
    ? me.fracture / 40 + open * 0.35 + (me.seams < maxSeams ? 1.5 : 0) + (1 - me.health / maxHealth) * 2
    : 0
  const quiet = routes / 2
  const wait: Idea = [2.4 * (1 - bold), say("wait", some(pause / 2, pause + 6), roll() < 0.3 ? Bit.Down : 0)]
  const tight = mind.turtle / 100
  // Tetsu's great blows are easy to see coming, so a good Tetsu relies on quick hands and throws instead.
  const heavy = me.look === 1 ? 1 - quiet * 0.55 : 1
  const close = me.look === 1 ? 1 + quiet * 0.6 : 1

  if (foe.action === "launched" || foe.action === "down" || foe.action === "wake") {
    return pick(roll, [
      wait,
      [need * (gap > 1.4 ? 1.6 : 0.9) * (0.4 + quiet), say("mend", 75)],
      [3 * bold, say("sway", some(14, 30))],
      [2 * bold, go("low", 70)],
      [1.4 * bold * routes, go("overhead", 70)],
      [1.6 * bold, go("grab", 80)],
      [gap > 2 ? 1.5 : 0, go("wave")]
    ])
  }
  if (gap > 2.5) {
    const jump = Math.abs(gap - leapLength(me)) < 0.9 ? 1.4 : 0
    return pick(roll, [
      wait,
      [need * (gap > 3 ? 1.3 : 0.5) * (0.3 + quiet), say("mend", 75)],
      [2.6 * bold, say("dash", 34)],
      [1.6, go("jabs", 60)],
      [(me.look === 0 ? 1.7 : 1.3) * (gap > 3 ? 1.4 : 0.8), go("wave")],
      [1.2, say("sway", some(18, 44))],
      [jump * bold, say("leap", 60)]
    ])
  }
  if (gap > 1.35) {
    return pick(roll, [
      wait,
      [finish ? 5 : ready ? 0.5 : 0, go(gap < reach(me, "palmArt") ? "palmArt" : "art")],
      [2 * bold * heavy, go(routes > 0 && roll() < 0.6 ? "palmRush" : "palm", 30)],
      [0.9 * bold * heavy * Math.min(1, routes), go("rush", 20)],
      [1.6 * bold * close, say("dash", 26)],
      [1.1 * bold, go("lowsRush", 40)],
      [1.2 * bold, say("leap", 60)],
      [0.9 * bold * heavy, go("overhead", 24)],
      [1.8, say("sway", some(16, 40))],
      [0.7, say("back", some(10, 26))],
      [0.6, go(routes > 0 ? "palmWave" : "wave", 30)],
      [0.8 * skill.guard, say("cover", some(14, 34), roll() < 0.6 ? Bit.Down : 0)],
      [tight * 3, go("grab", 40)]
    ])
  }
  return pick(roll, [
    wait,
    [finish ? 6 : ready ? 0.8 : 0, go(roll() < 0.5 ? "lowsArt" : "jabsArt")],
    [2.6 * bold, go(routes === 0 ? "jabs" : routes === 1 ? "jabsRush" : roll() < 0.5 ? "jabsLaunch" : "jabsRush")],
    [2.1 * bold, go(routes === 0 ? "low" : roll() < 0.5 ? "lows" : "lowsRush")],
    [(0.9 + tight * 4) * bold * close, go("grab", 30)],
    [(0.6 + tight * 2) * bold * heavy, go("overhead", 20)],
    [0.8 * bold, go(punishment(s), 20)],
    [1.7 * skill.guard, say("cover", some(12, 30), roll() < 0.6 ? Bit.Down : 0)],
    [1, say("retreat", some(18, 30))],
    [0.5, say("back", some(10, 22))],
    [0.3, say("hop", 44)]
  ])
}
