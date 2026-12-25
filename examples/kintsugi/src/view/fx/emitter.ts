import type { Burst, SparkKind, Sparks } from "../../render/shot.ts"
import type { V3 } from "../../rig/math.ts"

type Rest = Partial<Omit<Burst, "kind" | "count" | "size" | "life" | "at">>

/** Seconds a burst stays on the list for a renderer that has not drawn yet. */
const memory = 2

/** The list of everything a film has thrown into the air. */
export class Emitter implements Sparks {
  bursts: Burst[] = []
  gone = 0
  /** The clock for bursts that do not say when they went off. */
  now = 0

  tick(seconds: number) {
    this.now = seconds
    const old = this.bursts.findIndex(burst => burst.seconds > seconds - memory)
    const drop = old < 0 ? this.bursts.length : old
    this.bursts.splice(0, drop)
    this.gone += drop
  }

  add(kind: SparkKind, count: number, size: number, life: number, at: V3, rest: Rest = {}) {
    if (count < 1) return
    this.bursts.push({
      kind, count, size, life, at, seconds: this.now, spread: [0.02, 0.02, 0.02], velocity: [0, 0, 0],
      scatter: [0, 0, 0],
      tone: 0, ...rest
    })
  }
}

/** What a push on the lake that is repeated in every frame counts in this one. It is tuned for sixty frames a second. */
export const share = (step: number) => Math.min(2, step * 60)

/** Turns a rate per second into whole particles, whatever the frame rate is. */
export function meter() {
  const owed = new Map<string, number>()
  return (key: string, perSecond: number, step: number) => {
    const sum = (owed.get(key) ?? 0) + perSecond * step
    owed.set(key, sum % 1)
    return Math.floor(sum)
  }
}
