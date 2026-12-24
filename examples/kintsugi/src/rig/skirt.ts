import {
  add, clamp, compose, dot, mix, mix3, normalize, place, scale, sub, turn, unturn, type Frame, type V3
} from "./math.ts"
import { partIndex } from "./parts.ts"

interface Plate {
  readonly name: string
  /** The hinge, the way out from the body and the way along the edge, in the pelvis. */
  readonly hinge: V3
  readonly out: V3
  readonly along: V3
  readonly legs: readonly ("thighL" | "thighR")[]
  /** How far it leans out at rest, and how far it may swing along the edge. */
  readonly flare: number
  readonly sway: number
}
const plates = (deep: number, wide: number): readonly Plate[] => [
  { name: "skirtF", hinge: [0, -0.03, deep], out: [0, 0, 1], along: [1, 0, 0], legs: ["thighL", "thighR"], flare: 0.12, sway: 0.16 },
  { name: "skirtB", hinge: [0, -0.03, -deep], out: [0, 0, -1], along: [-1, 0, 0], legs: ["thighL", "thighR"], flare: 0.12, sway: 0.16 },
  { name: "skirtSideL", hinge: [wide, -0.03, 0], out: [1, 0, 0], along: [0, 0, 1], legs: ["thighL"], flare: 0.14, sway: 0.4 },
  { name: "skirtSideR", hinge: [-wide, -0.03, 0], out: [-1, 0, 0], along: [0, 0, 1], legs: ["thighR"], flare: 0.14, sway: 0.4 }
]
const sets = [plates(0.115, 0.145), plates(0.115, 0.145)] as const
/** Metres from the hinge to where the weight of a plate is, and the thickness of a thigh under it. */
const arm = 0.24
const thigh = [0.07, 0.095] as const
const gravity: V3 = [0, -13, 0]
const step = 1 / 120

interface State {
  bob: V3
  speed: V3
  low: number
  middle: number
}

/** The direction a plate hangs in, from how far it leans out and along. */
const hang = (plate: Plate, lean: number, sway: number): V3 =>
  add(scale(add(scale(plate.out, Math.sin(lean)), [0, -Math.cos(lean), 0]), Math.cos(sway)), scale(plate.along, Math.sin(sway)))

/** How far the thigh pushes the plate out, and how far it takes it along. */
function pushed(plate: Plate, look: 0 | 1, pelvis: Frame, frames: readonly Frame[]) {
  let low = 0.02
  let middle = 0
  for (const leg of plate.legs) {
    const thighFrame = frames[partIndex[leg]!]!
    const way = unturn(pelvis, scale(thighFrame.y, -1))
    const root = unturn(pelvis, sub(thighFrame.at, pelvis.at))
    const lean = clamp(Math.atan2(dot(way, plate.out), -way[1]), -1.2, 1.7)
    const gap = dot(sub(plate.hinge, root), plate.out) * Math.cos(lean)
    low = Math.max(low, lean + Math.asin(clamp((thigh[look] - gap) / arm, -0.9, 0.9)))
    if (plate.legs.length === 1) middle = 0.5 * clamp(Math.atan2(dot(way, plate.along), -way[1]), -1.2, 1.7)
  }
  return { low: Math.min(low, 1.6), middle }
}

/** The four plates of the skirt: pendulums on hinges that lie on the thighs when a leg comes up. */
export function createSkirt(look: 0 | 1) {
  const set = sets[look]
  let states: State[] | undefined
  let last: Frame | undefined
  const still = (pelvis: Frame, frames: readonly Frame[]) => set.map((plate): State => {
    const { low, middle } = pushed(plate, look, pelvis, frames)
    const way = turn(pelvis, hang(plate, Math.max(plate.flare, low), middle))
    return { bob: add(place(pelvis, plate.hinge), scale(way, arm)), speed: [0, 0, 0], low, middle }
  })
  return {
    reset() {
      states = undefined
    },
    /** Move everything with a body that has been put somewhere else. */
    carry(by: V3) {
      if (states) for (const state of states) state.bob = add(state.bob, by)
      if (last) last = { ...last, at: add(last.at, by) }
    },
    /** Swing the plates and put them into the frames. */
    update(frames: Frame[], seconds: number, wind: V3) {
      const pelvis = frames[partIndex.pelvis!]!
      states ??= still(pelvis, frames)
      const before = last ?? pelvis
      last = pelvis
      const count = Math.max(1, Math.ceil(seconds / step - 1e-6))
      const h = seconds / count
      set.forEach((plate, i) => {
        const state = states![i]!
        const { low, middle } = pushed(plate, look, pelvis, frames)
        const [lowBefore, middleBefore] = [state.low, state.middle]
        let [lean, sway] = [0, 0]
        for (let k = 1; k <= count; k++) {
          const u = k / count
          const mixed: Frame = {
            x: normalize(mix3(before.x, pelvis.x, u)), y: normalize(mix3(before.y, pelvis.y, u)),
            z: normalize(mix3(before.z, pelvis.z, u)), at: mix3(before.at, pelvis.at, u)
          }
          const hinge = place(mixed, plate.hinge)
          const drag = Math.exp(-(hinge[1] < 0.22 ? 9 : 3.6) * h)
          const speed = add(scale(sub(state.speed, wind), drag), add(wind, scale(gravity, h)))
          const free = unturn(mixed, sub(add(state.bob, scale(speed, h)), hinge))
          const [out, up, along] = [dot(free, plate.out), free[1], dot(free, plate.along)]
          const centre = mix(middleBefore, middle, u)
          lean = clamp(Math.atan2(out, -up), mix(lowBefore, low, u), 1.75)
          if (out < 0 && up > 0) lean = 1.75
          sway = clamp(Math.atan2(along, Math.hypot(out, up)), centre - plate.sway, centre + plate.sway)
          const bob = add(hinge, scale(turn(mixed, hang(plate, lean, sway)), arm))
          if (h > 1e-6) {
            const real = scale(sub(bob, state.bob), 1 / h)
            const fast = Math.hypot(...real)
            state.speed = fast > 9 ? scale(real, 9 / fast) : real
          }
          state.bob = bob
        }
        state.low = low
        state.middle = middle
        frames[partIndex[plate.name]!] = compose(pelvis, frameOf(plate, lean, sway))
      })
    }
  }
}

/** The plate in the pelvis: its length along -y, its face or its edge along z. */
function frameOf(plate: Plate, lean: number, sway: number): Frame {
  const face = add(scale(plate.out, Math.cos(lean)), [0, Math.sin(lean), 0])
  const edge = sub(scale(plate.along, Math.cos(sway)), scale(hang(plate, lean, 0), Math.sin(sway)))
  const [x, z] = plate.legs.length === 2 ? [edge, face] : [face, edge]
  return { x, y: scale(hang(plate, lean, sway), -1), z, at: plate.hinge }
}
