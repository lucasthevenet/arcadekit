import { mix, smooth, type V3 } from "./math.ts"
import { pose, shift } from "./acts.ts"
import type { Pose } from "./skeleton.ts"

export interface Gait {
  /** Metres covered by a left and a right step together. */
  readonly cycle: number
  /** Share of the cycle a foot stays on the ground. */
  readonly duty: number
  /** How high the foot is carried. */
  readonly lift: number
  /** Where the feet pass each other, and how far apart they are. */
  readonly middle: number
  readonly wide: number
  /** Radians: the toes as the foot lands, and as it pushes off. */
  readonly landing: number
  readonly push: number
  /** The rise of the hips on each step, the roll over the standing leg and the counter-turn of the shoulders. */
  readonly bob: number
  readonly sway: number
  readonly twist: number
  /** Turn of the feet. */
  readonly toes: V3
}

const wrap = (x: number) => x - Math.floor(x)

/** A walk at a point of its cycle. The standing foot moves back as fast as the body moves on, so it never slides. */
export function stride(base: Pose, g: Gait, travelled: number): Pose {
  const phase = travelled / g.cycle
  const reach = g.cycle * g.duty / 2
  const step = (at: number) => {
    const p = wrap(at)
    if (p < g.duty) {
      const u = p / g.duty
      return { x: reach * (1 - 2 * u), y: 0, pitch: g.landing * (1 - smooth(0, 0.22, u)) + g.push * smooth(0.62, 1, u) }
    }
    const u = (p - g.duty) / (1 - g.duty)
    return {
      x: mix(-reach, reach, u * u * (3 - 2 * u)), y: g.lift * Math.sin(Math.PI * u) ** 1.2,
      pitch: mix(g.push * 1.3, g.landing, smooth(0.1, 0.95, u))
    }
  }
  const [l, r] = [step(phase), step(phase + 0.5)]
  const beat = 2 * Math.PI * phase
  const over = Math.sin(beat + 0.6)
  const rise = -Math.cos(2 * beat - 0.5) * g.bob
  const moved = shift(base, 0, rise, over * g.sway * 0.1)
  const turn = (v: V3, yaw: number, roll: number): V3 => [v[0], v[1] + yaw, v[2] + roll]
  return pose(moved, {
    hipTurn: turn(base.hipTurn, -Math.cos(beat) * g.twist * 0.5, over * g.sway),
    spine: turn(base.spine, Math.cos(beat) * g.twist, -over * g.sway * 1.3),
    footL: [g.middle + l.x, l.y, -g.wide], soleL: [l.pitch, g.toes[0], 0],
    footR: [g.middle + r.x, r.y, g.wide], soleR: [r.pitch, g.toes[1], 0]
  })
}
