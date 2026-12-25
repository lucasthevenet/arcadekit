import { clamp, mix, place, smooth } from "../road/road.ts"
import type { Course } from "../road/courses.ts"
import { ease, lens, pull, spring, type Lens } from "./math.ts"
import { add, scale, type Vec } from "./mesh.ts"
import type { SceneState } from "./scene.ts"

/** Where a fallen rider's body is, once the ride is over for it. */
export interface Fallen {
  readonly at: Vec
  readonly way: Vec
}

/** A camera that somebody seems to hold while riding along. It never feeds back into the rules. */
export function chase() {
  let back = 3
  let side = 1.6
  let height = 1.1
  let u = 0
  let roll = 0
  let fov = 1.15
  let bend = 0
  let turn = 0
  const sway = { gap: spring(), side: spring(), yaw: spring(), nod: spring(), lift: spring() }
  let last = { v: 0, knock: 0 }
  let fall: { eye: Vec; target: Vec } | undefined

  function follow(course: Course, state: SceneState, fallen: Fallen | null, dt: number, cut: boolean, aspect: number): Lens {
    const { road } = course
    const p = state.player
    if (cut) {
      fall = undefined
      last = { v: p.v, knock: Math.floor(p.s / 5.5) }
      for (const s of Object.values(sway)) s.value = s.speed = 0
    }
    // Look at the road a second and a half ahead. Before a bend the camera swings in behind the rider.
    let sharpest = 0
    for (let i = 0; i < 6; i++) sharpest = Math.max(sharpest, Math.abs(road.curvature(p.s + p.v * 0.25 * i)))
    const k = road.curvature(p.s)
    const goal = {
      bend: smooth(1 / 150, 1 / 70, sharpest),
      back: mix(2.7 + 0.45 + 0.022 * (p.v - 18) + 0.55 * (1 - p.tuck), 3.8, p.slide),
      side: course.view(p.s)[0] * (1 - p.slide) * (1 - 0.62 * bend),
      height: mix(course.view(p.s)[1] + 0.12 * (1 - p.tuck), 0.96, p.slide),
      roll: -2.3 * k - 0.004 * p.carve,
      fov: mix(1.09, 1.27, smooth(14, 34, p.v)) + 0.035 * p.slide + 0.14 * smooth(11, 28, p.v)
    }
    const to = (value: number, target: number, rate: number) => (cut ? target : ease(value, target, rate, dt))
    bend = to(bend, goal.bend, 3.2)
    back = to(back, goal.back, 2.6)
    side = to(side, goal.side, 2.6)
    height = to(height, goal.height, 1.7)
    roll = to(roll, goal.roll, 3)
    fov = to(fov, goal.fov, 1.5)
    u = to(u, (p.u + 0.13 * p.vu) * 0.94 - k * 5.6 - 0.3 * p.slide * Math.sign(k), 8)

    // The hands. Each spring answers something the ride does.
    if (dt > 0) {
      const push = clamp((p.v - last.v) / dt / 8, -1, 1)
      pull(sway.gap, push * 0.3, 0.27, 0.62, dt)
      pull(sway.side, -p.vu * 0.05, 1.1, 0.42, dt)
      pull(sway.yaw, k * 1.4, 1.7, 0.3, dt)
      const knock = Math.floor(p.s / 5.5)
      if (knock !== last.knock) {
        const hard = Math.abs(Math.sin(knock * 127.1) * 43758.5) % 1
        sway.nod.speed += (hard > 0.86 ? 0.09 : 0.03) * smooth(4, 24, p.v)
        sway.lift.speed += (hard > 0.86 ? 0.12 : 0.04) * smooth(4, 24, p.v)
      }
      pull(sway.nod, 0, 4.6, 0.26, dt)
      pull(sway.lift, 0, 3.4, 0.32, dt)
      last = { v: p.v, knock }
    }
    const ahead = road.at(p.s + clamp(p.v * 0.9, 12, 28))
    const here = road.at(p.s)
    const off = Math.atan2(Math.sin(ahead.heading - here.heading), Math.cos(ahead.heading - here.heading))
    turn = to(turn, clamp(off * 0.62, -0.36, 0.36) * bend, 5)

    const away = back + sway.gap.value
    let eye = place(road, p.s - away, u + side + sway.side.value, height + sway.lift.value) as Vec
    const rider = place(road, p.s, p.u, 0.66)
    const far = place(road, p.s + 7, u * 0.6, 0.7)
    let target: Vec = add(scale(rider, 0.76), scale(far, 0.24))
    const swing = turn + sway.yaw.value * 0.2
    const look = add(target, scale(eye, -1))
    const [c, s] = [Math.cos(swing), Math.sin(swing)]
    target = add(eye, [look[0] * c - look[2] * s, look[1] + sway.nod.value + 0.6 * here.grade * away, look[0] * s + look[2] * c])

    if (fallen) {
      fall ??= { eye, target }
      const behind = add(fallen.at, scale(fallen.way, -3))
      const goalEye: Vec = [behind[0], Math.max(behind[1], fallen.at[1]) + 1.1, behind[2]]
      fall = {
        eye: fall.eye.map((n, i) => ease(n, goalEye[i]!, 2.8, dt)) as unknown as Vec,
        target: fall.target.map((n, i) => ease(n, fallen.at[i]!, 8, dt)) as unknown as Vec
      }
      eye = fall.eye
      target = fall.target
    }
    // A tall window sees the same width of road, so it opens further up and down.
    const wide = aspect < 1 ? fov * mix(0.72, 1, aspect) : fov
    return lens(eye, target, wide, aspect, roll)
  }
  return { follow }
}
export type Chase = ReturnType<typeof chase>
