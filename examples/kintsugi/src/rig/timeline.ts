import { add, clamp, dot, length, mix, mix3, scale, sub, type V3 } from "./math.ts"
import { channels, roots, type Build, type Channel, type Pose } from "./skeleton.ts"

/**
 * How a key is reached from the one before it. `hit` gathers speed and stops dead, `snap` leaves at once and settles,
 * `flow` runs through the key without stopping, `over` shoots past it and comes back.
 */
export type Ease = "soft" | "hit" | "snap" | "flow" | "line" | "over"
export interface Key {
  /** In ticks. */
  readonly at: number
  readonly pose: Pose
  readonly ease: Ease
  /** Swing the hands and the kicking foot around the shoulder and the hip instead of taking the straight way. */
  readonly arc: boolean
}
export const key = (at: number, pose: Pose, ease: Ease = "soft", arc = false): Key => ({ at, pose, ease, arc })

const shape = (ease: Ease, u: number) => {
  switch (ease) {
    case "line": return u
    case "flow":
    case "soft": return u * u * (3 - 2 * u)
    case "hit": return u ** 2.4
    case "snap": return 1 - (1 - u) ** 3
    case "over": return u * u * (3 - 2 * u) + 6 * (u * (1 - u)) ** 2
    default: {
      const never: never = ease
      return never
    }
  }
}

/**
 * Ticks each part of the body runs ahead of the hands. The hips start a movement and the head and wrists finish it,
 * which bends every straight blend into a whip.
 */
const lead: Partial<Record<Channel, number>> = {
  hips: 1, hipTurn: 1.1, spine: 0.5, head: 0.4, elbowL: 0.2, elbowR: 0.2, wristL: -0.5, wristR: -0.5
}

function find(keys: readonly Key[], t: number) {
  let i = 0
  while (i < keys.length - 2 && t >= keys[i + 1]!.at) i++
  return i
}

function along(keys: readonly Key[], channel: Channel, t: number): V3 {
  const i = find(keys, t)
  const a = keys[i]!
  const b = keys[i + 1] ?? a
  const [p, q] = [a.pose[channel], b.pose[channel]]
  const span = b.at - a.at
  if (span <= 0) return t < b.at ? p : q
  const u = clamp((t - a.at) / span)
  if (b.ease !== "flow") return mix3(p, q, shape(b.ease, u))
  // A cubic whose speed at each key is that of the line between its neighbours, so motion does not stop there.
  const after = keys[i + 2]
  const before = a.ease === "flow" ? keys[i - 1] : undefined
  const out = before ? scale(sub(q, before.pose[channel]), span / (b.at - before.at)) : ([0, 0, 0] as const)
  const into = after ? scale(sub(after.pose[channel], p), span / (after.at - a.at)) : ([0, 0, 0] as const)
  const [u2, u3] = [u * u, u * u * u]
  const [h0, h1, h2, h3] = [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, 3 * u2 - 2 * u3, u3 - u2]
  return add(add(scale(p, h0), scale(out, h1)), add(scale(q, h2), scale(into, h3)))
}

/** The direction turns at an even rate while the distance changes, as a limb does around its joint. */
function around(p: V3, q: V3, u: number): V3 {
  const [a, b] = [length(p), length(q)]
  if (a < 1e-4 || b < 1e-4) return mix3(p, q, u)
  const [m, n] = [scale(p, 1 / a), scale(q, 1 / b)]
  const angle = Math.acos(clamp(dot(m, n), -1, 1))
  if (angle < 0.05 || angle > 3.05) return mix3(p, q, u)
  const s = Math.sin(angle)
  const way = add(scale(m, Math.sin((1 - u) * angle) / s), scale(n, Math.sin(u * angle) / s))
  return scale(way, mix(a, b, u))
}

/** The pose of a clip at a time. `whip` scales how far the hips run ahead; 0 moves everything together. */
export function sample(build: Build, keys: readonly Key[], t: number, whip = 1): Pose {
  const first = keys[0]!
  const last = keys[keys.length - 1]!
  if (keys.length === 1) return first.pose
  const now = clamp(t, first.at, last.at)
  const i = find(keys, now)
  const [a, b] = [keys[i]!, keys[i + 1]!]
  const u = clamp((now - a.at) / Math.max(1e-6, b.at - a.at))
  const shown = u < 0.35 ? a.pose : b.pose
  const out: Record<string, unknown> = { openL: shown.openL, openR: shown.openR }
  for (const c of channels) out[c] = along(keys, c, clamp(now + (lead[c] ?? 0) * whip, first.at, last.at))
  const pose = out as unknown as Pose
  if (!b.arc) return pose
  const [from, to, here] = [roots(build, a.pose), roots(build, b.pose), roots(build, pose)]
  const v = shape(b.ease, u)
  const swung: Record<string, V3> = {}
  for (const c of ["handL", "handR", "footL", "footR"] as const) {
    // A foot that stays on the ground keeps its place there.
    if ((c === "footL" || c === "footR") && a.pose[c][1] < 0.03 && b.pose[c][1] < 0.03) continue
    swung[c] = add(here[c], around(sub(a.pose[c], from[c]), sub(b.pose[c], to[c]), v))
  }
  return { ...pose, ...swung }
}
