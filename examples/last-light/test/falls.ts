import type { Course } from "../src/road/courses.ts"
import type { Ground } from "../src/road/ground.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../src/world/mesh.ts"
import { boneIndex, bones, rest, type Bone, type Limb } from "../src/world/rider/bones.ts"
import { mover, stand } from "../src/world/rider/motion.ts"
import { limbRest, sides, type Skeleton } from "../src/world/rider/pose.ts"
import type { Solid } from "../src/world/rider/solids.ts"
import { tumble } from "../src/world/rider/tumble.ts"
import { after, turned, twist, undo, type Turn } from "../src/world/rider/turn.ts"
import type { RiderState } from "../src/world/scene.ts"

// Falls without a picture: throw a rider off his board and measure what a player would see of it.

export interface Fall {
  readonly cause: NonNullable<RiderState["cause"]>
  readonly s: number
  readonly u?: number
  readonly v?: number
  readonly vu?: number
  readonly tuck?: number
  readonly slide?: number
  readonly side?: number
  /** What stands or drives near him and his board, `time` seconds after the fall began. */
  readonly solids?: (time: number, ...places: readonly Vec[]) => readonly Solid[]
}

const degree = 180 / Math.PI
const turn = (s: Skeleton, bone: Bone) => s.turns[boneIndex[bone]]!
const place = (s: Skeleton, bone: Bone) => s.places[boneIndex[bone]]!
const carried = (s: Skeleton, bone: Bone, p: Vec): Vec => add(place(s, bone), turned(turn(s, bone), sub(p, rest[bone])))
const angle = (a: Turn, b: Turn) =>
  2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * degree
const between = (a: Vec, b: Vec) => Math.acos(Math.min(1, Math.max(-1, dot(a, b)))) * degree
const far = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

const joints: readonly (readonly [Bone, Bone])[] = [
  ["pelvis", "waist"], ["waist", "ribs"], ["ribs", "chest"], ["chest", "neck"], ["neck", "head"],
  ...sides.flatMap((s): readonly (readonly [Bone, Bone])[] => [
    ["chest", `collar${s}`], [`collar${s}`, `upper${s}`], [`upper${s}`, `fore${s}`], [`fore${s}`, `hand${s}`],
    ["pelvis", `thigh${s}`], [`thigh${s}`, `shin${s}`], [`shin${s}`, `foot${s}`]
  ])
]
const trunk = ["pelvis", "waist", "ribs", "chest"] as const
const flesh = bones.filter(name => !/deck|nose|tail|wheel/.test(name))

/** How far each joint is past what a person can do, in degrees. */
export function strained(s: Skeleton) {
  const past: Record<string, number> = {}
  const bend = (name: string, value: number, low: number, high: number) => {
    past[name] = Math.max(0, low - value, value - high)
  }
  const relative = (a: Bone, b: Bone) => after(undo(turn(s, a)), turn(s, b))
  const spin = (q: Turn, axis: Vec) => {
    const [x, y, z, w] = twist(q, axis)
    const full = 2 * Math.atan2(dot([x, y, z], axis), w) * degree
    return full > 180 ? full - 360 : full < -180 ? full + 360 : full
  }
  const tip = (q: Turn, axis: Vec) => between(turned(q, axis), axis)
  const up: Vec = [0, 1, 0]
  const [back, neck] = [relative("pelvis", "chest"), relative("chest", "head")]
  bend("back bend", tip(back, up), 0, 80)
  bend("back twist", Math.abs(spin(back, up)), 0, 50)
  bend("neck bend", tip(neck, up), 0, 70)
  bend("neck twist", Math.abs(spin(neck, up)), 0, 80)
  for (const side of sides) {
    const out = side === "L" ? -1 : 1
    const at = limbRest[side]
    const limbs = [["elbow", "upper", "fore", 155], ["knee", "thigh", "shin", 155]] as const
    for (const [name, a, b, most] of limbs) {
      const [first, second] = [turned(turn(s, `${a}${side}`), at[a].along), turned(turn(s, `${b}${side}`), at[b].along)]
      const hinge = turned(turn(s, `${a}${side}`), unit(cross(at[a].along, at[a].fold)))
      const other = turned(turn(s, `${b}${side}`), unit(cross(at[b].along, at[b].fold)))
      bend(`${name} ${side}`, Math.atan2(dot(cross(first, second), hinge), dot(first, second)) * degree, -6, most)
      bend(`${name} hinge ${side}`, between(hinge, other), 0, 9)
    }
    const arm = turned(relative("chest", `upper${side}`), at.upper.along)
    bend(`shoulder ${side}`, between(arm, unit([0.6 * out, -0.25, -0.75])), 0, 106)
    const leg = turned(relative("pelvis", `thigh${side}`), at.thigh.along)
    bend(`hip ${side}`, between(leg, unit([0.17 * out, -0.64, -0.75])), 0, 75)
    bend(`wrist ${side}`, tip(relative(`fore${side}`, `hand${side}`), at.fore.along), 0, 80)
    bend(`ankle ${side}`, angle(turn(s, `shin${side}`), turn(s, `foot${side}`)), 0, 62)
  }
  return past
}

/** How deep a point with a radius lies in the land. */
export function sunk(ground: Ground, [x, y, z]: Vec, radius: number) {
  const e = 0.1
  const h = ground.height(x, z)
  const dx = (ground.height(x + e, z) - ground.height(x - e, z)) / (2 * e)
  const dz = (ground.height(x, z + e) - ground.height(x, z - e)) / (2 * e)
  return radius - (y - h) / Math.hypot(dx, 1, dz)
}

/** How deep a ball lies in a solid, or something below 0 when it does not touch it. */
function pressed(solid: Solid, p: Vec, radius: number) {
  if (solid.kind === "lump") return radius - solid.far(...p, new Float64Array(3), 0)
  if (solid.kind === "capsule") {
    const line = sub(solid.to, solid.from)
    const t = Math.min(1, Math.max(0, dot(sub(p, solid.from), line) / (dot(line, line) || 1)))
    return radius + solid.radius - far(p, add(solid.from, scale(line, t)))
  }
  const from = sub(p, solid.at)
  const off = solid.axes.map((axis, i) => Math.abs(dot(from, axis)) - solid.half[i]!)
  const outside = Math.hypot(...off.map(d => Math.max(0, d)))
  return radius - (outside > 0 ? outside : Math.max(...off))
}

/** Round bars that fill a clothed body, measured on its skin: a bone, its two ends at rest and a radius. */
const filling: readonly (readonly [Bone, Vec, Vec, number])[] = [
  ["pelvis", [-0.06, 0.96, -0.03], [0.06, 0.96, -0.03], 0.13],
  ["waist", [-0.055, 1.12, -0.03], [0.055, 1.12, -0.03], 0.125],
  ["ribs", [-0.055, 1.24, -0.03], [0.055, 1.24, -0.03], 0.125],
  ["chest", [-0.07, 1.36, -0.028], [0.07, 1.36, -0.028], 0.125],
  ["head", [0, 1.68, -0.035], [0, 1.7, -0.025], 0.128],
  ...sides.flatMap((side): readonly (readonly [Bone, Vec, Vec, number])[] => {
    const at = (bone: Limb) => rest[`${bone}${side}`]
    const [foot, out] = [at("foot"), Math.sign(at("foot")[0])]
    return [
      [`upper${side}`, at("upper"), at("fore"), 0.062], [`fore${side}`, at("fore"), at("hand"), 0.032],
      [`hand${side}`, add(at("hand"), [0.02 * out, -0.05, -0.02]), add(at("hand"), [0.04 * out, -0.125, -0.02]), 0.04],
      [`thigh${side}`, at("thigh"), at("shin"), 0.085], [`shin${side}`, at("shin"), at("foot"), 0.065],
      [`foot${side}`, [foot[0], 0.036, 0.05], [foot[0], 0.034, -0.18], 0.034]
    ]
  })
]
export const balls = (s: Skeleton) =>
  filling.flatMap(([bone, from, to, radius]) => [0, 0.25, 0.5, 0.75, 1].map(t =>
    ({ bone, radius, p: carried(s, bone, add(from, scale(sub(to, from), t))) })))

/** How deep the body lies in anything solid, and with which bone. */
export function deepest(s: Skeleton, solids: readonly Solid[]) {
  let most: readonly [metres: number, bone: string] = [-Infinity, ""]
  for (const { p, radius, bone } of balls(s)) {
    for (const solid of solids) {
      const deep = pressed(solid, p, radius)
      if (deep > most[0]) most = [deep, bone]
    }
  }
  return most
}

/** How a body holds itself: how upright its trunk is, from -1 on his head to 1, and the bend of knees and hips in degrees. */
export function posture(s: Skeleton) {
  const trunk = unit(sub(place(s, "neck"), place(s, "pelvis")))
  const legs = sides.map(side => {
    const [hip, knee, foot] = [place(s, `thigh${side}`), place(s, `shin${side}`), place(s, `foot${side}`)]
    const thigh = unit(sub(knee, hip))
    return { knee: between(thigh, unit(sub(foot, knee))), hip: 180 - between(thigh, trunk) }
  })
  return { upright: trunk[1], bent: Math.max(...legs.map(({ knee, hip }) => Math.max(knee, hip))) }
}

export interface Report {
  /** Metres from where he fell to where he lies, along the ground, and the seconds until he did. */
  readonly way: number
  readonly rested: number
  /** The seconds until the body says that its trunk has come down on the land. */
  readonly landed: number
  readonly end: Vec
  readonly last: Skeleton
  /** The widest open joint, in metres. */
  readonly gap: number
  /** The fastest turn of a bone of the trunk and of any other, in degrees a second. */
  readonly trunk: readonly [number, string]
  readonly limb: readonly [number, string]
  /** All the turning of the pelvis, in full turns. */
  readonly turns: number
  readonly strained: readonly [number, string]
  readonly sunk: readonly [number, string]
  readonly pressed: readonly [number, string]
  /** The middle of the body over the ground at the end, and its lowest part over it. */
  readonly height: number
  readonly hover: number
  /** The furthest any bone moved in a picture after the end, in metres and degrees. */
  readonly tremble: number
  /** How far the first picture is from where the pictures before it were going, in m/s and in degrees. */
  readonly jump: readonly [number, number]
  readonly sound: boolean
}

export const style = { seed: 3, lean: 1, sink: 1, loose: 1 }

/** Ride for half a second, fall, and look at every picture of the next `seconds`. */
export function watch(
  course: Course,
  ground: Ground,
  fall: Fall,
  fps: number,
  seconds = 4.6,
  see?: (bones: Skeleton, time: number) => void
): Report {
  const { cause, s, u = 1.7, v = 20, vu = 0, tuck = 0.6, slide = 0, side = 1, solids = () => [] } = fall
  // As in the rules, the inside of a bend is shorter.
  const along = v / (1 - course.road.curvature(s) * u)
  const ride = (time: number): RiderState => ({
    s: s + along * time, u: u + vu * time, v, vu, steer: 0, tuck, slide, side, carve: v * v * course.road.curvature(s), strain: 0.2,
    sway: 0, fallen: null, cause: null, finished: null
  })
  const mind = mover(course.road, style)
  let moment = mind.step(ride(-0.5), 0, true)
  let before = moment
  for (let i = -29; i <= 0; i++) {
    before = moment
    moment = mind.step(ride(i / 60), 1 / 60, false)
  }
  const start = stand(moment)
  const shortly = stand(before)
  const body = tumble(ground, start, moment.frame, { ...ride(0), fallen: 0, cause }, solids(0, start.places[0]!))
  const from = body.middle()

  const worst = { trunk: [0, ""], limb: [0, ""], strained: [0, ""], sunk: [-9, ""], pressed: [-9, ""] } as
    Record<"trunk" | "limb" | "strained" | "sunk" | "pressed", [number, string]>
  const note = (key: keyof typeof worst, value: number, what: string) => {
    if (value > worst[key][0] || Number.isNaN(value)) worst[key] = [value, what]
  }
  let [gap, turns, tremble, rested, sound] = [0, 0, 0, 0, true]
  let jump: readonly [number, number] = [0, 0]
  let landed = Infinity
  let old = start
  const count = Math.round(seconds * fps)
  for (let i = 1; i <= count; i++) {
    const time = i / fps
    const solid = solids(time, body.middle(), body.board())
    const now = stand(body.step(1 / fps, solid))
    see?.(now, time)
    if (landed === Infinity) landed = time - (body.down() ?? -Infinity)
    sound &&= now.places.every(p => p.every(Number.isFinite)) && now.turns.every(q => q.every(Number.isFinite))
    for (const name of flesh) {
      const speed = angle(turn(old, name), turn(now, name)) * fps
      note((trunk as readonly string[]).includes(name) ? "trunk" : "limb", speed, `${name}@${time.toFixed(2)}`)
    }
    turns += angle(turn(old, "pelvis"), turn(now, "pelvis")) / 360
    const moved = Math.max(...flesh.map(name => far(place(old, name), place(now, name))))
    if (moved * fps > 0.05) rested = time
    if (time > 3.8) {
      const turnedBy = Math.max(...flesh.map(name => angle(turn(old, name), turn(now, name))))
      tremble = Math.max(tremble, moved * 1000, turnedBy)
    }
    if (i === 1) {
      jump = [
        Math.max(...flesh.map(name =>
          far(scale(sub(place(now, name), place(old, name)), fps), scale(sub(place(start, name), place(shortly, name)), 60)))),
        Math.max(...flesh.map(name => angle(turn(old, name), turn(now, name))))
      ]
    }
    // Sixty looks a second are enough for the joints.
    const looks = i % Math.max(1, Math.round(fps / 60)) === 0
    if (looks) for (const [a, b] of joints) gap = Math.max(gap, far(carried(now, a, rest[b]), place(now, b)))
    // A pose of the ride may ask more of a joint than a fall does, and has a moment to let go.
    if (looks && time > 0.7) {
      for (const [name, past] of Object.entries(strained(now))) note("strained", past, `${name}@${time.toFixed(2)}`)
    }
    // Every fifteenth of a second is enough to find what lies in the ground.
    if (i % Math.round(fps / 15) === 0) {
      for (const { p, radius, bone } of balls(now)) note("sunk", sunk(ground, p, radius), `${bone}@${time.toFixed(2)}`)
      // A hand held low may reach under a car when it comes, and takes a moment to get out.
      if (time > 0.5) {
        const [deep, bone] = deepest(now, solid)
        note("pressed", deep, `${bone}@${time.toFixed(2)}`)
      }
    }
    old = now
  }
  const end = body.middle()
  const low = balls(old).map(({ p, radius }) => -sunk(ground, p, radius))
  return {
    way: Math.hypot(end[0] - from[0], end[2] - from[2]),
    rested, landed, end, last: old, gap, turns, tremble, jump, sound,
    height: end[1] - ground.height(end[0], end[2]),
    hover: Math.min(...low),
    ...worst
  }
}
