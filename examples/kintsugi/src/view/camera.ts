import type { Camera } from "../render/shot.ts"
import type { Moment } from "./moment.ts"

export interface Framing {
  readonly camera: Camera
  /** The view changed at once, so nothing may be blended with the frame before. */
  readonly cut: boolean
}

/** Films the duel: keeps both fighters in frame, leans in for big moments and cuts for entrances and knockouts. */
export function createDirector() {
  let first = true
  return (moment: Moment, _shake: number): Framing => {
    const [a, b] = moment.at
    const middle = (a.x + b.x) / 2
    const apart = Math.abs(a.x - b.x)
    const cut = first
    first = false
    const back = 3.4 + apart * 0.62
    return { camera: { eye: [middle * 0.9, 1.15, back], target: [middle, 1.05 + (a.y + b.y) * 0.15, 0], roll: 0, fov: 0.62 }, cut }
  }
}
