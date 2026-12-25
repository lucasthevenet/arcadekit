import type { Bolt, Drop, Light } from "../../render/shot.ts"
import type { V3 } from "../../rig/math.ts"
import type { Moment } from "../../rig/moment.ts"
import { meter, share, type Emitter } from "./emitter.ts"

/** Sagi's crescent and Tetsu's wave while they are on their way, with what they tear out of the lake. */
export function createThrown(out: Emitter) {
  const due = meter()
  return ({ duel, alpha, step, seconds }: Moment) => {
    const bolts: Bolt[] = []
    const lights: Light[] = []
    const drops: Drop[] = []
    for (const shot of duel.shots) {
      const look = duel.fighters[shot.owner].look
      const toward = shot.vx < 0 ? -1 : 1
      const x = shot.x - shot.vx * (1 - alpha)
      const age = Math.max(0, shot.age - 1 + alpha) / 60
      const at: V3 = [x, look ? 0 : shot.y, 0.05]
      const speed = shot.vx * 60
      const rate = (name: string, perSecond: number) => due(shot.id + name, perSecond, step)
      bolts.push({ look, at, toward, seconds: age, strength: shot.strength, seed: shot.id % 31 })
      if (look === 0) {
        lights.push({ at: [x - toward * 0.1, shot.y, 0.35], radius: 3.6, color: [4.5, 8, 15] })
        out.add("spark", rate("spark", 260), 0.0028, 0.42, at, {
          tone: 1, spread: [0.06, 0.5, 0.05], velocity: [speed * 0.32, 0.1, 0.1], scatter: [1, 0.9, 0.8]
        })
        out.add("shard", rate("shard", 26), 0.011, 1, at, {
          tone: 0, spread: [0.06, 0.45, 0.04], velocity: [speed * 0.45, 0.5, 0.2], scatter: [0.8, 0.8, 0.6]
        })
        out.add("droplet", rate("water", 90), 0.007, 0.6, [x - toward * 0.1, 0.02, 0.03], {
          spread: [0.14, 0.005, 0.06], velocity: [speed * 0.3, 1.1, 0], scatter: [0.7, 0.8, 0.6]
        })
        drops.push({ x, z: 0.03, radius: 0.13, push: -0.0035 * share(step) })
      } else {
        lights.push({ at: [x, 0.45, 0.4], radius: 3.2, color: [13, 4.4, 0.8] })
        out.add("droplet", rate("water", 900), 0.017, 0.8, [x + toward * 0.06, 0.05, 0], {
          spread: [0.12, 0.05, 0.36], velocity: [speed * 0.5, 2.1, 0.1], scatter: [1.2, 1.9, 1.1]
        })
        out.add("shard", rate("stone", 70), 0.038, 1.2, [x, 0.12, 0], {
          tone: 1, spread: [0.2, 0.1, 0.4], velocity: [speed * 0.6, 2.5, 0], scatter: [1.1, 1.2, 0.8]
        })
        out.add("molten", rate("heart", 40), 0.009, 1, [x, 0.2, 0], {
          spread: [0.2, 0.1, 0.35], velocity: [speed * 0.5, 2.3, 0], scatter: [1.4, 1.3, 1]
        })
        out.add("mist", rate("mist", 46), 0.34, 0.8, [x - toward * 0.1, 0.12, 0], {
          spread: [0.2, 0.06, 0.32], velocity: [speed * 0.3, 0.9, 0], scatter: [0.4, 0.4, 0.4]
        })
        const push = 0.012 * share(step)
        for (const z of [-0.35, 0, 0.35]) drops.push({ x: x + toward * 0.2, z, radius: 0.24, push: -push })
        drops.push({ x: x + Math.sin(seconds * 40) * 0.1, z: Math.cos(seconds * 31) * 0.4, radius: 0.1, push })
      }
    }
    return { bolts, lights, drops }
  }
}
