import type { Body, Drop, Light } from "../../render/shot.ts"
import { smooth, type V3 } from "../../rig/math.ts"
import { partIndex, parts } from "../../rig/parts.ts"
import { duelClock, type Moment } from "../../rig/moment.ts"
import { meter, share, type Emitter } from "./emitter.ts"

const chest = partIndex.chest!
const hands = [partIndex.fistL!, partIndex.fistR!]
const gold: V3 = [1, 0.56, 0.2]
const glow = (at: V3, radius: number, tint: V3, amount: number): Light => ({
  at, radius, color: [tint[0] * amount, tint[1] * amount, tint[2] * amount]
})

/** What a fighter gives off for as long as something lasts: mending, an Art, a dash, breaking and coming back. */
export function createAuras(out: Emitter) {
  const due = meter()
  const last: [readonly V3[], readonly V3[]] = [[], []]
  return (moment: Moment, bodies: readonly [Body, Body]) => {
    const { duel, step } = moment
    const lights: Light[] = []
    const drops: Drop[] = []
    let veil = 0
    bodies.forEach(({ frames }, seat) => {
      const { action, frame, facing, wounds, look, y } = duel.fighters[seat]!
      const heart = frames[chest]!.at
      const rate = (name: string, perSecond: number) => due(seat + name, perSecond, step)
      const was = last[seat]!
      last[seat] = frames.map(({ at }) => at)
      if (action === "mend") {
        // Gold is drawn out of the air and the lake from all around, and closes the wounds.
        const calling = smooth(0, 12, frame)
        const pull: V3 = [heart[0], heart[1] + 0.05, heart[2] + 0.1]
        out.add("dust", rate("mend", 420 * calling), 0.0036, 1.05, [heart[0], 0.75, 0.05], {
          spread: [1.15, 0.75, 0.75], velocity: [0, 0.35, 0], scatter: [0.6, 0.6, 0.5], pull
        })
        out.add("ember", rate("rise", 34 * calling), 0.0035, 1.4, [heart[0], 0.6, 0.1], {
          spread: [0.28, 0.6, 0.2], velocity: [0, 0.7, 0], scatter: [0.3, 0.4, 0.3]
        })
        const pulse = 1 + 0.3 * Math.sin(duelClock(moment) * 9)
        lights.push(glow([heart[0], heart[1], 0.6], 3.4, gold, (look ? 6 : 3.4) * pulse * calling))
      }
      if (action === "art") {
        const open = smooth(0, 6, frame)
        veil = Math.max(veil, open * (1 - smooth(64, 90, frame)))
        for (const hand of hands) {
          const at = frames[hand]!.at
          if (frame < 20) {
            out.add("dust", rate("gather" + hand, 520), 0.004, 0.5, at, {
              spread: [0.6, 0.6, 0.4], scatter: [1, 1, 1], pull: at
            })
          } else if (frame < 82) {
            out.add("spark", rate("art" + hand, 300), 0.0036, 0.6, at, {
              tone: look ? 2 : 0, spread: [0.05, 0.05, 0.05], velocity: [facing, 0.4, 0], scatter: [1.8, 1.8, 1.4]
            })
          }
        }
        out.add("ember", rate("burn", 80 * open), 0.004, 1.5, [heart[0], 0.7, 0], {
          tone: look ? 2 : 0, spread: [0.35, 0.7, 0.25], velocity: [0, 1, 0], scatter: [0.6, 0.5, 0.5]
        })
        // From below, like a fire at the feet. White porcelain needs far less of it than black glaze.
        const fire = (look ? 11 : 5) * open * (1 - smooth(70, 100, frame))
        lights.push(glow([heart[0] + facing * 0.55, 0.75, 0.85], 4.5, look ? [1, 0.32, 0.1] : gold, fire))
      }
      if ((action === "dash" || action === "backdash") && y < 0.05 && frame < 16) {
        const way = action === "dash" ? facing : -facing
        const at: V3 = [heart[0] - way * 0.12, 0.03, 0.05]
        out.add("droplet", rate("dash", 640), 0.009, 0.7, at, {
          spread: [0.14, 0.01, 0.13], velocity: [way * -2, 1.35, 0], scatter: [1.1, 1.1, 1.1]
        })
        out.add("mist", rate("spray", 28), 0.24, 0.6, [at[0], 0.12, 0.05], {
          spread: [0.12, 0.05, 0.1], velocity: [way * -1.1, 0.5, 0], scatter: [0.4, 0.3, 0.4]
        })
        drops.push(
          { x: at[0], z: 0.1, radius: 0.15, push: -0.011 * share(step) },
          { x: at[0] - way * 0.1, z: -0.12, radius: 0.12, push: 0.006 * share(step) }
        )
      }
      // An open wound bleeds a drop of gold now and then.
      const open = wounds.filter(wound => wound.mended < 0 && wound.size > 1).length
      if (open && duel.phase === "fight") {
        out.add("molten", rate("bleed", Math.min(2.4, open * 0.45)), 0.0075, 1.4, [heart[0], heart[1] - 0.1, 0.14], {
          spread: [0.12, 0.25, 0.04], velocity: [0, -0.2, 0.15], scatter: [0.25, 0.2, 0.15]
        })
      }
      const lost = duel.winner !== -1 && duel.winner !== seat
      if (duel.phase === "broken" && lost) {
        const left = 1 - smooth(60, 240, duel.phaseTick)
        out.add("ember", rate("ash", 95 * left), 0.0045, 3.2, [heart[0], 0.15, 0], {
          spread: [0.6, 0.1, 0.4], velocity: [0, 0.75, 0], scatter: [0.4, 0.5, 0.4]
        })
        lights.push(glow([heart[0], 0.35, 0.3], 3, [1, 0.4, 0.1], 5 * left))
      }
      if (duel.phase === "whole" && step > 0) {
        // Each piece on its way back pulls a thread of gold behind it.
        parts.forEach((_, i) => {
          const [now, then] = [frames[i]!.at, was[i]]
          if (!then) return
          const speed = Math.hypot(now[0] - then[0], now[1] - then[1], now[2] - then[2]) / step
          if (speed > 0.5 && speed < 25) out.add("dust", rate("thread" + i, 34), 0.0038, 0.8, now, {
            spread: [0.05, 0.05, 0.05], scatter: [0.3, 0.3, 0.3], pull: heart
          })
        })
        lights.push(glow([heart[0], heart[1], 0.6], 3.2, gold, 4))
      }
    })
    return { lights, drops, veil }
  }
}
