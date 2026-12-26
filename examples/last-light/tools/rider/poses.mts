// Usage: node --experimental-strip-types tools/rider/poses.mts out.json
// Writes where every bone is in the poses that the clothes are draped in, as the ride itself would hold them.
import { writeFileSync } from "node:fs"
import { courses } from "../../src/road/courses.ts"
import { add, sub, type Vec } from "../../src/world/mesh.ts"
import { bones, boneIndex, rest, type Bone, type Side } from "../../src/world/rider/bones.ts"
import { mover } from "../../src/world/rider/motion.ts"
import { pose, stance, type Key, type Ride } from "../../src/world/rider/pose.ts"
import { after, around, blend, turned, type Turn } from "../../src/world/rider/turn.ts"
import type { RiderState } from "../../src/world/scene.ts"

const still: RiderState = {
  s: 300, u: 1.88, v: 14, vu: 0, steer: 0, tuck: 0, slide: 0, side: 1, carve: 0, strain: 0, sway: 0, fallen: null,
  cause: null, finished: null
}
const moments: Record<string, Partial<RiderState>> = {
  ease: { v: 5, finished: 6 },
  cruise: {},
  tuck: { v: 26, tuck: 1 },
  heelside: { v: 18, carve: -5.5, steer: -0.6 },
  toeside: { v: 18, carve: 5.5, steer: 0.6 },
  heelSlide: { v: 17, slide: 1, side: -1, carve: -4 },
  toeSlide: { v: 17, slide: 1, side: 1, carve: 4 },
  wobble: { v: 24, strain: 1, sway: 0.4 }
}

/** No ride looks like this, but a fall does: every limb thrown out. */
const star: Key = {
  hips: [0, 0.93, 0],
  pelvis: [0, -6, 0],
  chest: [0, -12, 0],
  head: [0, -4, 0],
  left: { hand: [0.24, 0.42, -0.06], elbow: [1, 0, 0.6] },
  right: { hand: [0.24, 0.42, -0.06], elbow: [1, 0, 0.6] },
  front: { at: [0, -0.36], toes: -24 },
  back: { at: [0, 0.36], toes: 24 }
}
/** Upright on two straight legs, to pull one knee up from. */
const tall: Key = {
  ...star,
  hips: [0, 1.08, 0],
  left: { hand: [0.3, -0.36, -0.2], elbow: [0.5, 0, 1] },
  right: { hand: [0.3, -0.36, -0.2], elbow: [0.5, 0, 1] },
  front: { at: [0.1, 0], toes: 10 },
  back: { at: [-0.1, 0], toes: 10 }
}
const calm: Ride = {
  board: { yaw: 0, tilt: 0, rolled: 0 }, lean: 0, top: 0, hips: [0, 0, 0], pelvis: [0, 0, 0], chest: [0, 0, 0],
  head: [0, 0, 0], arms: { L: [0, 0, 0], R: [0, 0, 0] }, plant: null, rest: 0
}

/** One knee at the chest, as falls bend it, while the other leg stays straight. */
function lifted(side: Side) {
  const { turns, places } = pose(stance(tall), calm)
  const of = (name: string) => boneIndex[`${name}${side}` as Bone]
  const pelvis = turns[boneIndex.pelvis]!
  const thigh = after(pelvis, around([1, 0, 0], 2))
  const shin = after(thigh, around([1, 0, 0], -2.05))
  const put = (name: string, turn: Turn, at: Vec) => {
    turns[of(name)] = turn
    places[of(name)] = at
  }
  const beyond = (name: string, next: string) => {
    const along = sub(rest[`${next}${side}` as Bone], rest[`${name}${side}` as Bone])
    return add(places[of(name)]!, turned(turns[of(name)]!, along))
  }
  put("hip", blend(pelvis, thigh, 0.5), places[of("thigh")]!)
  put("thigh", thigh, places[of("thigh")]!)
  put("knee", blend(thigh, shin, 0.5), beyond("thigh", "knee"))
  put("shin", shin, beyond("thigh", "shin"))
  put("foot", shin, beyond("shin", "foot"))
  put("toes", shin, beyond("foot", "toes"))
  return { turns, places }
}

const ridden = Object.entries(moments).map(([name, own]) => {
  const rider = { ...still, ...own }
  const ride = mover(courses.coast.road, { seed: 3, lean: 1, sink: 1, loose: 0 })
  let moment = ride.step(rider, 0, true)
  for (let i = 0; i < 240; i++) moment = ride.step(rider, 1 / 60, false)
  const { turns, places } = moment.skeleton
  return { name, turns, places, wind: rider.v }
})
const thrown = { star: pose(stance(star), calm), liftL: lifted("L"), liftR: lifted("R") }
const poses = [...ridden, ...Object.entries(thrown).map(([name, held]) => ({ name, ...held, wind: 0 }))]
writeFileSync(process.argv[2]!, JSON.stringify({ bones, rest: bones.map(name => rest[name]), poses }))
