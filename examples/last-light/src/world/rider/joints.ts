import type { Vec } from "../mesh.ts"
import type { Bodies } from "./bodies.ts"
import { after, swing, undo, type Turn } from "./turn.ts"

/** What two bodies share: a point of each, from its middle, and how strongly flesh slows the joint down. */
interface Link {
  readonly a: number
  readonly b: number
  /** This one may move, as a shoulder does when the arm goes up. */
  on: Vec
  readonly to: Vec
  readonly flesh: number
}

/** A shoulder, a hip, or one of the joints of the back. It may point anywhere within a cone and twist a little. */
export interface Ball extends Link {
  readonly kind: "ball"
  /** The way the second body points at rest, and the middle of its cone, both as the first body sees them. */
  readonly along: Vec
  readonly middle: Vec
  readonly cone: number
  readonly twist: number
}
/** A knee or an elbow. It folds one way. Each direction is seen by the body it belongs to. */
export interface Hinge extends Link {
  readonly kind: "hinge"
  readonly pins: readonly [Vec, Vec]
  readonly lines: readonly [Vec, Vec]
  readonly low: number
  readonly high: number
}
export type Joint = Ball | Hinge

/**
 * What the muscles of a joint want, and how much: newton metres for each radian it is off, and at most. A joint without
 * a goal just stays as it is, as one does that only skin and cloth hold.
 */
export interface Wish {
  readonly goal: Turn | number | null
  readonly force: number
  readonly most: number
}

const { abs, atan2, max, min, sqrt } = Math

/** Radians a second at which a body that starts beyond a limit is let in. */
const closing = 1.6

/** The joints of a body, in the order they are given. */
export function joints(world: Bodies, list: readonly Joint[]) {
  const { turn, pastTurn, carry, bend } = world
  const v = new Float64Array(12)
  const settled = list.map(joint => (joint.kind === "ball" ? undo(swing(joint.along, joint.middle)) : null))
  /** How far each joint has opened its limits: cone and twist, or straight and folded. */
  const open = new Float64Array(list.length * 2)
  const read = new Float64Array(2)

  /** The turn of the second body as the first one sees it, now or when this step began. */
  function between(q: Float64Array, a: number, b: number): Turn {
    const [i, j] = [a * 4, b * 4]
    return after([-q[i]!, -q[i + 1]!, -q[i + 2]!, q[i + 3]!], [q[j]!, q[j + 1]!, q[j + 2]!, q[j + 3]!])
  }

  /** The angle between the limb and the middle of its cone, whose axis is left in `v` at 6, and its twist. */
  function measureBall({ a, b, along, middle }: Ball, home: Turn) {
    carry(turn, b, along[0], along[1], along[2], v, 0)
    carry(turn, a, middle[0], middle[1], middle[2], v, 3)
    const x = v[1]! * v[5]! - v[2]! * v[4]!
    const y = v[2]! * v[3]! - v[0]! * v[5]!
    const z = v[0]! * v[4]! - v[1]! * v[3]!
    const size = sqrt(x * x + y * y + z * z)
    v[6] = x / (size || 1)
    v[7] = y / (size || 1)
    v[8] = z / (size || 1)
    read[0] = atan2(size, v[0]! * v[3]! + v[1]! * v[4]! + v[2]! * v[5]!)
    const [i, j] = [a * 4, b * 4]
    const [ax, ay, az, aw] = [-turn[i]!, -turn[i + 1]!, -turn[i + 2]!, turn[i + 3]!]
    const [bx, by, bz, bw] = [turn[j]!, turn[j + 1]!, turn[j + 2]!, turn[j + 3]!]
    const x1 = aw * bx + ax * bw + ay * bz - az * by
    const y1 = aw * by - ax * bz + ay * bw + az * bx
    const z1 = aw * bz + ax * by - ay * bx + az * bw
    const w1 = aw * bw - ax * bx - ay * by - az * bz
    const [hx, hy, hz, hw] = home
    const x2 = w1 * hx + x1 * hw + y1 * hz - z1 * hy
    const y2 = w1 * hy - x1 * hz + y1 * hw + z1 * hx
    const z2 = w1 * hz + x1 * hy - y1 * hx + z1 * hw
    const w2 = w1 * hw - x1 * hx - y1 * hy - z1 * hz
    const spun = x2 * middle[0] + y2 * middle[1] + z2 * middle[2]
    read[1] = 2 * (w2 < 0 ? atan2(-spun, -w2) : atan2(spun, w2))
  }

  /** How far a hinge is folded. Its pin is left in `v` at 0. */
  function measureHinge({ a, b, pins, lines }: Hinge) {
    carry(turn, a, pins[0][0], pins[0][1], pins[0][2], v, 0)
    carry(turn, a, lines[0][0], lines[0][1], lines[0][2], v, 3)
    carry(turn, b, lines[1][0], lines[1][1], lines[1][2], v, 6)
    const x = v[4]! * v[8]! - v[5]! * v[7]!
    const y = v[5]! * v[6]! - v[3]! * v[8]!
    const z = v[3]! * v[7]! - v[4]! * v[6]!
    read[0] = atan2(x * v[0]! + y * v[1]! + z * v[2]!, v[3]! * v[6]! + v[4]! * v[7]! + v[5]! * v[8]!)
  }

  list.forEach((joint, i) => {
    if (joint.kind === "ball") {
      measureBall(joint, settled[i]!)
      open[i * 2] = max(joint.cone, read[0]!)
      open[i * 2 + 1] = max(joint.twist, abs(read[1]!))
    } else {
      measureHinge(joint)
      open[i * 2] = min(joint.low, read[0]!)
      open[i * 2 + 1] = max(joint.high, read[0]!)
    }
  })

  /** Take back whatever no person could do. */
  function limit() {
    list.forEach((joint, i) => {
      const { a, b } = joint
      if (joint.kind === "ball") {
        measureBall(joint, settled[i]!)
        const over = read[0]! - open[i * 2]!
        if (over > 0) bend(a, b, v[6]!, v[7]!, v[8]!, over)
        const spun = read[1]!
        const wrung = abs(spun) - open[i * 2 + 1]!
        if (wrung > 0) bend(a, b, v[0]!, v[1]!, v[2]!, spun > 0 ? -wrung : wrung)
        return
      }
      const [pin, other] = joint.pins
      carry(turn, a, pin[0], pin[1], pin[2], v, 0)
      carry(turn, b, other[0], other[1], other[2], v, 3)
      const x = v[4]! * v[2]! - v[5]! * v[1]!
      const y = v[5]! * v[0]! - v[3]! * v[2]!
      const z = v[3]! * v[1]! - v[4]! * v[0]!
      const size = sqrt(x * x + y * y + z * z)
      if (size > 1e-7) {
        const angle = atan2(size, v[0]! * v[3]! + v[1]! * v[4]! + v[2]! * v[5]!)
        bend(a, b, x / size, y / size, z / size, angle)
      }
      measureHinge(joint)
      const off = min(0, read[0]! - open[i * 2]!) + max(0, read[0]! - open[i * 2 + 1]!)
      if (off !== 0) bend(a, b, v[0]!, v[1]!, v[2]!, -off)
    })
  }

  /** Let the muscles pull for `h` seconds. */
  function strain(wishes: readonly Wish[], h: number) {
    list.forEach((joint, i) => {
      const { goal, force, most } = wishes[i]!
      const { a, b } = joint
      const soft = 1 / (force * h * h)
      if (typeof goal === "number") {
        if (joint.kind !== "hinge") return
        measureHinge(joint)
        const off = goal - read[0]!
        const sign = off < 0 ? -1 : 1
        bend(a, b, v[0]! * sign, v[1]! * sign, v[2]! * sign, abs(off), soft, most * h * h)
        return
      }
      const [x, y, z, w] = after(goal ?? between(pastTurn, a, b), undo(between(turn, a, b)))
      const size = sqrt(x * x + y * y + z * z)
      if (size < 1e-6) return
      const sign = w < 0 ? -1 : 1
      carry(turn, a, (x / size) * sign, (y / size) * sign, (z / size) * sign, v, 0)
      bend(a, b, v[0]!, v[1]!, v[2]!, 2 * atan2(size, abs(w)), soft, most * h * h)
    })
  }

  /** Bring the ends of all joints together. */
  function hold() {
    for (const { a, b, on, to } of list) {
      carry(turn, a, on[0], on[1], on[2], v, 0)
      carry(turn, b, to[0], to[1], to[2], v, 3)
      world.hold(a, b, v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!)
    }
  }

  /** Flesh slows every joint down. */
  function calm(h: number, tense: number) {
    for (const { a, b, flesh } of list) world.damp(a, b, flesh * tense * h)
    for (let i = 0; i < list.length; i++) {
      const joint = list[i]!
      const [low, high] = joint.kind === "ball" ? [joint.cone, joint.twist] : [joint.low, joint.high]
      open[i * 2] = joint.kind === "ball" ? max(low, open[i * 2]! - closing * h) : min(low, open[i * 2]! + closing * h)
      open[i * 2 + 1] = max(high, open[i * 2 + 1]! - closing * h)
    }
  }
  return { limit, strain, hold, calm }
}
