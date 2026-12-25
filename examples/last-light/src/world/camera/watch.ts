import { clamp } from "../../road/road.ts"
import { ease } from "../math.ts"
import { add, sub, type Vec } from "../mesh.ts"

/** Something round and upright: a trunk, a pole, or a part of a car. */
export interface Post {
  readonly x: number
  readonly z: number
  readonly radius: number
}

/** What a camera must keep out of when it leaves the road. */
export interface Surroundings {
  readonly height: (x: number, z: number) => number
  readonly posts: readonly Post[]
}

/** Where a fallen rider's body is, once the ride is over for it. */
export interface Fallen {
  readonly at: Vec
  readonly way: Vec
}

/** Metres around the lens that stay empty, and from the lens to the body. */
const room = 0.45
const boom = 2.9
/** Places around the body that are tried, the one behind it first. */
const turns = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7].map(i => i * 0.42)

/** The angle between two directions, the short way round. */
const between = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b))

/** How far a post is from the line between two places on the ground. */
function aside({ x, z }: Post, from: Vec, to: Vec) {
  const [dx, dz] = [to[0] - from[0], to[2] - from[2]]
  const t = clamp(((x - from[0]) * dx + (z - from[2]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return Math.hypot(from[0] + dx * t - x, from[2] + dz * t - z)
}

/** Slides along with a body that has fallen, a little behind it and to one side, and lets its bounces pass. */
export function watch({ height, posts }: Surroundings, eye: Vec, target: Vec, { at: start, way }: Fallen) {
  const away = sub(eye, start)
  let at = start
  let aim = sub(target, start)
  let angle = Math.atan2(away[2], away[0])
  let [x, z] = [eye[0], eye[2]]
  let far = Math.hypot(away[0], away[2])
  let high = away[1]
  let behind = Math.atan2(-way[2], -way[0])

  /** How far above the body the camera must be at the end of its boom, so that the land does not hide the body. */
  const over = (turn: number) => {
    let least = 1.05
    for (const share of [0.3, 0.55, 0.8, 1]) {
      const [x, z] = [at[0] + Math.cos(turn) * boom * share, at[2] + Math.sin(turn) * boom * share]
      least = Math.max(least, (height(x, z) + room * share - at[1]) / share)
    }
    return least
  }

  return ({ at: body, way }: Fallen, cars: readonly Post[], dt: number): { readonly eye: Vec; readonly target: Vec } => {
    const follow = (now: Vec, goal: Vec, rate: number) => now.map((n, i) => ease(n, goal[i]!, rate, dt)) as unknown as Vec
    const was = at
    at = follow(at, body, 11)
    aim = follow(aim, [0, 0, 0], 5)
    behind += between(Math.atan2(-way[2], -way[0]), behind) * (1 - Math.exp(-1.2 * dt))

    const close = [...posts, ...cars].filter(({ x, z, radius }) => Math.hypot(x - at[0], z - at[2]) < radius + boom + 1)
    const wish = behind + 0.32
    let best = { turn: wish, high: 0, cost: Infinity }
    for (const step of turns) {
      const turn = wish + step
      const place: Vec = [at[0] + Math.cos(turn) * boom, 0, at[2] + Math.sin(turn) * boom]
      const hidden = close.some(post => {
        const [dx, dz] = [at[0] - post.x, at[2] - post.z]
        const near = Math.hypot(dx, dz)
        // A body that lies against something is seen from its free side only.
        if (near < post.radius + 0.2) return Math.cos(turn) * dx + Math.sin(turn) * dz < 0.35 * near
        return aside(post, at, place) < post.radius + 0.15 ||
          Math.hypot(post.x - place[0], post.z - place[2]) < post.radius + room
      })
      const lift = over(turn)
      const cost = Math.abs(step) + 0.5 * Math.abs(between(turn, angle)) + 0.8 * (lift - 1.05) + (hidden ? 20 : 0)
      if (cost < best.cost) best = { turn, high: lift, cost }
    }
    angle += between(best.turn, angle) * (1 - Math.exp(-2 * dt))
    far = ease(far, boom, 1.8, dt)
    high = ease(high, best.high, best.high > high ? 5 : 1.8, dt)

    // Go from where it was, so that it passes a trunk on the side it is already on.
    x = ease(x + at[0] - was[0], at[0] + Math.cos(angle) * far, 12, dt)
    z = ease(z + at[2] - was[2], at[2] + Math.sin(angle) * far, 12, dt)
    for (const post of close) {
      const [dx, dz] = [x - post.x, z - post.z]
      const near = Math.hypot(dx, dz) || 1
      const push = Math.max(0, post.radius + room - near) / near
      x += dx * push
      z += dz * push
    }
    const eye: Vec = [x, Math.max(at[1] + high, height(x, z) + room), z]
    return { eye, target: add(at, aim) }
  }
}
