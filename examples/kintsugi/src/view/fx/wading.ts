import type { Body, Drop } from "../../render/shot.ts"
import type { V3 } from "../../rig/math.ts"
import { parts } from "../../rig/parts.ts"
import type { Moment } from "../../rig/moment.ts"
import { splash } from "./blows.ts"
import { share, type Emitter } from "./emitter.ts"

/** The height of a joint at which its piece touches the lake. */
const waterline = parts.map(({ kind }) => (kind === "foot" ? 0.125 : 0.07))
const feet = parts.flatMap(({ kind }, i) => (kind === "foot" ? [i] : []))

/** Ripples and splashes from every piece that goes through the surface: a step, a fall, a body that comes apart. */
export function createWading(out: Emitter) {
  const before: [V3[], V3[]] = [[], []]
  let calm = 0
  return ({ duel, step, seconds }: Moment, bodies: readonly [Body, Body]): Drop[] => {
    const drops: Drop[] = []
    bodies.forEach(({ frames }, seat) => {
      const loose = duel.phase === "broken" || duel.phase === "whole" || duel.phase === "over"
      const was = before[seat]!
      frames.forEach(({ at }, i) => {
        const then = was[i]
        was[i] = at
        if (!then || step <= 0 || !loose && !feet.includes(i)) return
        const line = waterline[i]!
        const fall = (then[1] - at[1]) / step
        const along = Math.hypot(at[0] - then[0], at[2] - then[2]) / step
        // A jump of metres in one frame is a cut or a new round, not a movement.
        if (Math.abs(fall) + along > 25) return
        const [low, high] = [Math.min(at[1], then[1]), Math.max(at[1], then[1])]
        if (low < line && high >= line && Math.abs(fall) > 0.25) {
          const force = Math.min(1, Math.abs(fall) / 6)
          const push = (fall > 0 ? -1 : 0.6) * (0.006 + force * 0.022)
          drops.push({ x: at[0], z: at[2], radius: 0.07 + force * 0.12, push })
          if (force > 0.12) splash(out, at[0], at[2], force * 0.45)
        } else if (at[1] < line && along > 0.5) {
          // A foot that is dragged through the water makes a bow wave.
          drops.push({ x: at[0], z: at[2], radius: 0.09, push: -Math.min(0.006, along * 0.0016) * share(step) })
        }
      })
    })
    // Even somebody who stands still is not quite still.
    if (step > 0 && seconds - calm > 1.1) {
      calm = seconds
      const [seat, foot] = [Math.floor(seconds * 3.7) % 2, feet[Math.floor(seconds * 1.9) % 2]!]
      const at = bodies[seat]?.frames[foot]?.at
      if (at && at[1] < 0.14) drops.push({ x: at[0], z: at[2], radius: 0.10, push: -0.0022 })
    }
    return drops
  }
}
