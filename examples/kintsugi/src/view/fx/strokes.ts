import { isMove, moves, type Limb, type MoveId } from "../../fight/moves.ts"
import type { Ribbon } from "../../render/shot.ts"
import { length, sub, type V3 } from "../../rig/math.ts"
import type { Puppet } from "../../rig/puppet.ts"
import type { Moment } from "../../rig/moment.ts"

interface Stroke {
  readonly key: string
  readonly gold: boolean
  readonly seed: number
  readonly width: number
  readonly points: { readonly at: V3; readonly born: number }[]
}
/** These are painted in ink. Everything heavier, and the Arts, in gold. */
const plain: ReadonlySet<MoveId> = new Set<MoveId>(["jab", "cross", "kick", "low", "airLight"])
const lifetime = 0.36
const finer = 4

/** A point on the smooth curve between b and c. */
function curve(a: V3, b: V3, c: V3, d: V3, t: number): V3 {
  const on = (i: 0 | 1 | 2) =>
    b[i] + 0.5 * t * (c[i] - a[i] + t * (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i] + t * (3 * (b[i] - c[i]) + d[i] - a[i])))
  return [on(0), on(1), on(2)]
}

/** The brush strokes that attacks leave behind them. Their clock stands still during hitstop, like the fighters do. */
export function createStrokes() {
  let strokes: Stroke[] = []
  let clock = 0
  let seed = 0
  return ({ duel, step }: Moment, puppets: readonly [Puppet, Puppet]): readonly Ribbon[] => {
    if (duel.freeze === 0) clock += step
    for (const seat of [0, 1] as const) {
      const { action, frame, turn, look } = duel.fighters[seat]
      if (!isMove(action) || action === "grab") continue
      const move = moves[look][action]
      if (frame < move.startup - 3 || frame > move.startup + move.active + 1) continue
      const limbs: readonly Limb[] = move.limb === "both" ? ["handL", "handR"] : [move.limb]
      for (const limb of limbs) {
        const key = `${seat}:${turn}:${limb}`
        const at = puppets[seat].limb(limb)
        let stroke = strokes.find(s => s.key === key)
        if (!stroke) {
          const heavy = !plain.has(action)
          stroke = {
            key, seed: ++seed % 97, gold: heavy, points: [],
            width: (look ? 0.115 : 0.085) * (heavy ? 1.25 : 1) * (limb.startsWith("foot") ? 1.15 : 1)
          }
          strokes.push(stroke)
        }
        const last = stroke.points.at(-1)
        if (!last || length(sub(last.at, at)) > 0.012) stroke.points.push({ at, born: clock })
      }
    }
    strokes = strokes.filter(({ points }) => clock - (points.at(-1)?.born ?? clock) < lifetime)
    return strokes.filter(({ points }) => points.length > 1).map(({ points, gold, seed, width }) => ({
      gold, seed, width,
      points: points.flatMap((point, i) => {
        const next = points[i + 1]
        if (!next) return [{ at: point.at, age: clock - point.born }]
        const before = points[i - 1] ?? point
        const after = points[i + 2] ?? next
        return Array.from({ length: finer }, (_, k) => ({
          at: curve(before.at, point.at, next.at, after.at, k / finer),
          age: clock - point.born - (next.born - point.born) * k / finer
        }))
      })
    }))
  }
}
