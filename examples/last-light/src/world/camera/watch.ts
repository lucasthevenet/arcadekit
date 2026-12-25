import { mix } from "../../road/road.ts"
import { ease } from "../math.ts"
import { add, sub, type Vec } from "../mesh.ts"
import type { Beside } from "../rider/beside.ts"
import { nearest, type Solid } from "../rider/solids.ts"

/** What a camera must keep out of when it leaves the road. */
export interface Surroundings {
  readonly height: (x: number, z: number) => number
  /** The solid things around a place. */
  readonly near: Beside
}

/** Where a fallen rider's body is, once the ride is over for it. */
export interface Fallen {
  readonly at: Vec
  readonly way: Vec
}

/** Metres around the lens that stay empty, and from the lens to the body. */
const room = 0.45
const boom = 2.9
/** Metres above the body, so that one looks over the grass and the ferns that he lies in. */
const raised = 1.9
/** Places around the body that are tried, the one behind it first. */
const turns = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7].map(i => i * 0.42)
/** Where along the boom something could stand in the way. */
const shares = [0.2, 0.35, 0.5, 0.65, 0.8, 1]

/** The angle between two directions, the short way round. */
const between = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b))

/** Slides along with a body that has fallen, a little behind it and to one side, and lets its bounces pass. */
export function watch(height: Surroundings["height"], eye: Vec, target: Vec, { at: start, way }: Fallen) {
  const away = sub(eye, start)
  let at = start
  let aim = sub(target, start)
  let angle = Math.atan2(away[2], away[0])
  let [x, y, z] = eye
  let far = Math.hypot(away[0], away[2])
  let high = away[1]
  let behind = Math.atan2(-way[2], -way[0])
  /** Seconds since the camera last got to where it wants to be. */
  let caught = 0
  const out = new Float64Array(3)

  /** How far above the body the camera must be at the end of its boom, so that the land does not hide the body. */
  const over = (turn: number) => {
    let least = raised
    for (const share of [0.3, 0.55, 0.8, 1]) {
      const [x, z] = [at[0] + Math.cos(turn) * boom * share, at[2] + Math.sin(turn) * boom * share]
      least = Math.max(least, (height(x, z) + room * share - at[1]) / share)
    }
    return least
  }
  /** How much of the way to the body is blocked, from 0 to 1. The body may lie against something. */
  const hidden = (turn: number, lift: number, solids: readonly Solid[]) => {
    const [dx, dz] = [Math.cos(turn) * boom, Math.sin(turn) * boom]
    const blocked = shares.filter(share => solids.some(solid =>
      nearest(solid, at[0] + dx * share, at[1] + 0.1 + lift * share, at[2] + dz * share, out, 0) < room * share - 0.05))
    return blocked.length / shares.length
  }

  return ({ at: body, way }: Fallen, solids: readonly Solid[], dt: number): { readonly eye: Vec; readonly target: Vec } => {
    const follow = (now: Vec, goal: Vec, rate: number) => now.map((n, i) => ease(n, goal[i]!, rate, dt)) as unknown as Vec
    const was = at
    at = follow(at, body, 11)
    aim = follow(aim, [0, 0, 0], 5)
    behind += between(Math.atan2(-way[2], -way[0]), behind) * (1 - Math.exp(-1.2 * dt))

    const wish = behind + 0.32
    let best = { turn: wish, high: 0, cost: Infinity }
    for (const step of turns) {
      const turn = wish + step
      const lift = over(turn)
      const plain = Math.abs(step) + 0.5 * Math.abs(between(turn, angle)) + 0.8 * (lift - raised)
      if (plain > best.cost) continue
      const blocked = hidden(turn, lift, solids)
      const cost = plain + (blocked && 10 + 10 * blocked)
      if (cost < best.cost) best = { turn, high: lift, cost }
    }
    angle += between(best.turn, angle) * (1 - Math.exp(-2 * dt))
    far = ease(far, boom, 1.8, dt)
    high = ease(high, best.high, best.high > high ? 5 : 1.8, dt)

    // Go from where it was, so that it passes a trunk on the side it is already on.
    const [dx, dz] = [x - was[0], z - was[2]]
    // Between the trunks of one tree there is no way on, and the view has to jump out.
    caught = Math.abs(between(angle, Math.atan2(dz, dx))) > 0.4 ? caught + dt : 0
    const jumps = caught > 0.4 && best.cost < 10
    if (jumps) angle = best.turn
    const left = jumps ? 0 : Math.exp(-12 * dt)
    x = at[0] + mix(Math.cos(angle) * far, dx, left)
    z = at[2] + mix(Math.sin(angle) * far, dz, left)
    y = at[1] + high
    for (let round = 0; round < 2; round++) {
      for (const solid of solids) {
        const push = room - nearest(solid, x, y, z, out, 0)
        if (push <= 0) continue
        x += out[0]! * push
        y += out[1]! * push
        z += out[2]! * push
      }
    }
    y = Math.max(y, height(x, z) + room)
    return { eye: [x, y, z], target: add(at, aim) }
  }
}
