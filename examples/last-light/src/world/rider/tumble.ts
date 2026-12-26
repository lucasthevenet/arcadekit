import type { Ground } from "../../road/ground.ts"
import { clamp, mix, smooth } from "../../road/road.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import { random } from "../noise.ts"
import type { RiderState } from "../scene.ts"
import { bodies } from "./bodies.ts"
import { axle, boneIndex, bones, deckHeight, rest, track, wheelRadius, type Bone, type Side } from "./bones.ts"
import { joints, type Joint, type Wish } from "./joints.ts"
import type { Frame, Moment } from "./motion.ts"
import { lay, limbRest, sides, wristTurn, type Skeleton } from "./pose.ts"
import { around, moved, nearest, topOf, type Solid } from "./solids.ts"
import { apart, propped, touching, type Flesh, type Hit } from "./touch.ts"
import { after, blend, facing, still, swing, turned, undo, type Turn } from "./turn.ts"

// A fall is display only: the rules have already ended the ride. Every part of the body is a stiff piece with a weight,
// joints that go no further than a person's, and muscles that let go after half a second.

const degree = Math.PI / 180
const up: Vec = [0, 1, 0]

type Piece =
  | "pelvis" | "waist" | "ribs" | "chest" | "neck" | "head"
  | `${"upper" | "fore" | "hand" | "thigh" | "shin" | "foot"}${Side}`
interface Part {
  readonly mass: number
  /** The bar its flesh fills, in the resting body, and how well it holds on to asphalt. */
  readonly from: Vec
  readonly to: Vec
  readonly radius: number
  readonly broad?: number
  readonly grip: number
}

const near = (bone: Bone, x: number, y: number, z: number): Vec => add(rest[bone], [x, y, z])
const across = (bone: Bone, half: number, y: number, z: number) =>
  ({ from: near(bone, -half, y, z), to: near(bone, half, y, z) })
const parts = {
  pelvis: { mass: 12, ...across("pelvis", 0.065, -0.02, -0.03), radius: 0.13, grip: 0.62 },
  waist: { mass: 8, ...across("waist", 0.06, 0.05, -0.044), radius: 0.128, grip: 0.62 },
  ribs: { mass: 9, ...across("ribs", 0.06, 0.05, -0.05), radius: 0.128, grip: 0.62 },
  chest: { mass: 14, ...across("chest", 0.075, 0.03, -0.053), radius: 0.128, grip: 0.62 },
  neck: { mass: 3, from: rest.neck, to: near("head", 0, 0, 0), radius: 0.06, grip: 0.5 },
  head: { mass: 5.5, from: near("head", 0, 0.045, -0.03), to: near("head", 0, 0.065, -0.005), radius: 0.132, grip: 0.4 },
  ...Object.fromEntries(sides.flatMap(side => {
    const out = side === "L" ? -1 : 1
    const toes = rest[`toes${side}`]
    return Object.entries({
      upper: { mass: 2.4, from: rest[`upper${side}`], to: rest[`fore${side}`], radius: 0.07, grip: 0.6 },
      fore: { mass: 1.6, from: rest[`fore${side}`], to: rest[`hand${side}`], radius: 0.036, grip: 0.5 },
      // The pucks in the gloves are made to slide.
      hand: {
        mass: 0.9, radius: 0.043, broad: 0.065, grip: 0.35,
        from: near(`hand${side}`, 0.018 * out, -0.05, -0.018), to: near(`fingers${side}`, -0.042 * out, -0.046, -0.016)
      },
      thigh: { mass: 8, from: rest[`thigh${side}`], to: rest[`shin${side}`], radius: 0.092, grip: 0.62 },
      shin: { mass: 3.8, from: rest[`shin${side}`], to: rest[`foot${side}`], radius: 0.072, grip: 0.62 },
      foot: { mass: 1.6, from: [toes[0], 0.038, 0.035], to: [toes[0], 0.036, -0.21], radius: 0.036, broad: 0.05, grip: 0.75 }
    } satisfies Record<string, Part>).map(([name, part]) => [name + side, part])
  }))
} as Record<Piece, Part>
const names = Object.keys(parts) as readonly Piece[]
const index = Object.fromEntries(names.map((name, i) => [name, i])) as Record<Piece, number>
const trunk: readonly Piece[] = ["pelvis", "waist", "ribs", "chest"]
/** The arm or the leg that each piece belongs to. Trunk, neck and head belong to none. */
const limbOf = names.map(name => {
  const side = name.at(-1)
  return /upper|fore|hand/.test(name) ? `arm${side}` : /thigh|shin|foot/.test(name) ? `leg${side}` : null
})

const list = names.map(name => {
  const { mass, from, to, radius } = parts[name]
  const long = Math.hypot(...sub(from, to)) + radius
  // Flesh and cloth hold a limb back long before its bones would.
  const fastest = trunk.includes(name) ? 11 : /neck|head|hand/.test(name) ? 14 : 18
  const inertia = 1.4 * mass * ((long * long) / 12 + (radius * radius) / 4) + 0.004
  return { name, middle: scale(add(from, to), 0.5), weight: { mass, inertia, fastest } }
})
const total = list.reduce((sum, { weight }) => sum + weight.mass, 0)
const boardBones = ["deck", "nose", "tail", "wheel0", "wheel1", "wheel2", "wheel3"] as const
const board = names.length
const boardMiddle: Vec = [0, 0.08, 0]
const weights = [...list.map(({ weight }) => weight), { mass: 3.4, inertia: 0.16, fastest: 17 }]

const flesh = names.map((name, body): Flesh => {
  const { from, to, radius, broad = radius, grip } = parts[name]
  return { body, from: sub(from, list[body]!.middle), to: sub(to, list[body]!.middle), radius, broad, grip }
})
const bar = (from: Vec, to: Vec, radius: number, grip: number): Flesh =>
  ({ body: board, from: sub(from, boardMiddle), to: sub(to, boardMiddle), radius, broad: radius, grip })
const plank = bar([0, deckHeight - 0.02, -0.36], [0, deckHeight - 0.02, 0.36], 0.07, 0)
const planks: readonly Flesh[] = [
  ...[-axle, axle].map(z => bar([-track, wheelRadius, z], [track, wheelRadius, z], wheelRadius, 0.2)),
  bar([0, deckHeight + 0.02, -0.465], [0, deckHeight + 0.02, 0.465], 0.02, 0.45),
  // All around the deck, or the corner of a car would cut into it.
  ...[-1, 1].flatMap(side => {
    const edge = (x: number, y: number, z: number): Vec => [x * side, deckHeight + y, z]
    const wide = [edge(0.1, -0.002, -0.3), edge(0.1, -0.002, 0.3)] as const
    return [
      bar(...wide, 0.018, 0.45),
      bar(edge(0.035, 0.015, -0.465), wide[0], 0.015, 0.45),
      bar(wide[1], edge(0.035, 0.015, 0.465), 0.015, 0.45)
    ]
  })
]

/** What must not run through what. */
const pairs = [
  ...sides.flatMap((side): [Piece, Piece][] => {
    const others = ["pelvis", "waist", "ribs", "chest", "head", "thighL", "thighR"] as const
    return ([`fore${side}`, `hand${side}`] as const).flatMap(arm => others.map((other): [Piece, Piece] => [arm, other]))
  }),
  ...sides.map((side): [Piece, Piece] => [`thigh${side}`, "ribs"]),
  ["thighL", "thighR"], ["shinL", "shinR"], ["footL", "footR"], ["shinL", "footR"], ["shinR", "footL"], ["shinL", "thighR"],
  ["shinR", "thighL"], ["foreL", "foreR"], ["handL", "handR"], ["handL", "foreR"], ["handR", "foreL"]
] as readonly (readonly [Piece, Piece])[]

/** What must not lie in the board. */
const underfoot: readonly Piece[] = ["pelvis", "waist", "chest", "head", "thighL", "thighR", "shinL", "shinR", "foreL", "foreR"]

/** How a joint is held: newton metres for each radian and at most, once by a frightened rider and once by a limp one. */
interface Tone {
  readonly goal: readonly [fright: Turn | number, limp: Turn | number]
  readonly force: readonly [fright: number, limp: number]
  readonly most: number
}
interface Knot {
  readonly joint: Joint
  readonly tone: Tone
}

/**
 * The joints of a body. `start` tells how the pins of knees and elbows lie before anything has moved, and `luck` picks
 * how he comes to lie: nobody lies there with both legs and both arms the same.
 */
function anatomy(start: Skeleton, luck: () => number): readonly Knot[] {
  const link = (first: Piece, second: Piece, bone: Bone, flesh: number) => {
    const [a, b] = [index[first], index[second]]
    return { a, b, on: sub(rest[bone], list[a]!.middle), to: sub(rest[bone], list[b]!.middle), flesh }
  }
  const spine = (
    first: Piece, second: Piece, cone: number, twist: number, curl: number, force: Tone["force"], flesh: number
  ): Knot => ({
    joint: {
      kind: "ball", ...link(first, second, second as Bone, flesh), along: up,
      middle: unit([0, 1, -Math.tan(curl * 0.4 * degree)]), cone: cone * degree, twist: twist * degree
    },
    tone: { goal: [facing(0, curl * degree, 0), facing(0, curl * 0.35 * degree, 0)], force, most: force[0] }
  })
  const back = [220, 45] as const
  /** The side whose leg stays drawn up. */
  const drawnUp: Side = luck() < 0.5 ? "L" : "R"
  const legs = (side: Side): readonly Knot[] => {
    const out = side === "L" ? -1 : 1
    const lax = side === drawnUp ? 0.6 + 0.4 * luck() : 0.4 * luck()
    const at = limbRest[side]
    const thigh = (bent: number, wide: number) =>
      lay(at.thigh, unit([wide * out, -Math.cos(bent * degree), -Math.sin(bent * degree)]), [0.25 * out, 0, -1])
    return [
      {
        joint: {
          kind: "ball", ...link("pelvis", `thigh${side}`, `thigh${side}`, 5), along: at.thigh.along,
          middle: unit([0.2 * out, -0.68, -0.7]), cone: 66 * degree, twist: 38 * degree
        },
        tone: { goal: [thigh(62, 0.12), thigh(mix(14, 58, lax), mix(0.16, 0.5, luck()))], force: [170, 22], most: 110 }
      },
      {
        joint: hinge(`thigh${side}`, `shin${side}`, 4, 148),
        tone: { goal: [78 * degree, mix(22, 88, lax) * degree], force: [120, 17], most: 90 }
      },
      {
        joint: {
          kind: "ball", ...link(`shin${side}`, `foot${side}`, `foot${side}`, 0.7), along: up,
          middle: up, cone: 42 * degree, twist: 18 * degree
        },
        tone: { goal: [still, facing(0, 22 * degree, 0)], force: [30, 5], most: 25 }
      }
    ]
  }
  const arms = (side: Side): readonly Knot[] => {
    const out = side === "L" ? -1 : 1
    const at = limbRest[side]
    const guard = lay(at.upper, unit([0.2 * out, 0.12, -1]), unit([0.9 * out, -0.75, 0]))
    const loose = lay(at.upper, unit([0.62 * out, -0.7, -0.3]), unit([0.5 * out, -0.2, 0.85]))
    return [
      {
        joint: {
          kind: "ball", ...link("chest", `upper${side}`, `upper${side}`, 1.1), along: at.upper.along,
          middle: unit([0.6 * out, -0.25, -0.75]), cone: 96 * degree, twist: 85 * degree
        },
        tone: { goal: [guard, loose], force: [75, 2.5], most: 55 }
      },
      {
        joint: hinge(`upper${side}`, `fore${side}`, 0.6, 146),
        tone: { goal: [112 * degree, 32 * degree], force: [45, 1.6], most: 35 }
      },
      {
        joint: {
          kind: "ball", ...link(`fore${side}`, `hand${side}`, `hand${side}`, 0.16), along: at.fore.along,
          middle: at.fore.along, cone: 62 * degree, twist: 80 * degree
        },
        tone: { goal: [still, still], force: [9, 0.8], most: 9 }
      }
    ]
  }
  function hinge(first: Piece, second: Piece, flesh: number, high: number): Joint {
    const side = first.slice(-1) as Side
    const [one, two] = (["thigh", "shin", "upper", "fore"] as const)
      .filter(name => first === name + side || second === name + side)
    const [a, b] = [limbRest[side][one!], limbRest[side][two!]]
    const pin = cross(a.along, a.fold)
    // The two pins may lie a degree apart in the ride, and stay as they are.
    const other = turned(undo(start.turns[boneIndex[second]]!), turned(start.turns[boneIndex[first]]!, pin))
    return {
      kind: "hinge", ...link(first, second, second as Bone, flesh), pins: [pin, other],
      lines: [a.along, unit(cross(other, cross(b.along, other)))],
      low: 1 * degree, high: high * degree
    }
  }
  return [
    spine("pelvis", "waist", 17, 9, 9, back, 9),
    spine("waist", "ribs", 17, 9, 9, back, 9),
    spine("ribs", "chest", 17, 9, 9, back, 9),
    spine("chest", "neck", 26, 24, 12, [40, 5], 1.6),
    spine("neck", "head", 26, 32, 14, [40, 5], 1.6),
    ...sides.flatMap(legs),
    ...sides.flatMap(arms)
  ]
}

export interface Tumble {
  /**
   * Move on by `dt` seconds. `solids` is what stands or drives near the body at the end of that time. The bones come
   * back in the last frame of the ride, which goes along with the body. `rules` is where the rules have him by then, if
   * that matters to anybody.
   */
  readonly step: (dt: number, solids?: readonly Solid[], rules?: Vec) => Moment
  /** The middle of the body, and how fast it moves. */
  readonly middle: () => Vec
  readonly speed: () => Vec
  /** The seconds since his trunk first came down on the land, or null as long as it has not. */
  readonly down: () => number | null
  /** Where the board is, which goes its own way. */
  readonly board: () => Vec
  readonly way: Vec
}

/** Seconds between two states of a fall. A picture shows a blend of the two around it, so every screen sees the same. */
const beat = 1 / 240
const steps = 2
const h = beat / steps
/** Seconds in which the first jolt reaches the body. */
const jolt = 0.1
/** What another rider gives a body that lies there, in m/s. */
const nudge = 1
/**
 * What leads a body that still moves to its place in the rules, in m/s². Nobody sees it beside what the road does. It
 * works in the air too and may add 2 or 3 m/s there, for without that he comes down too far away from the place where
 * the others go around him.
 */
const lead = 4

export function tumble(
  ground: Ground, start: Skeleton, frame: Frame, rider: RiderState, solids: readonly Solid[] = []
): Tumble {
  const pick = random(Math.round(rider.s * 100) + 17)
  const spread = () => pick() * 2 - 1
  const startTurn = (bone: Bone) => start.turns[boneIndex[bone]]!
  const started = (bone: Bone, p: Vec): Vec => add(start.places[boneIndex[bone]]!, turned(startTurn(bone), sub(p, rest[bone])))
  const way = turned(frame.turn, [0, 0, -1])
  const right = turned(frame.turn, [1, 0, 0])
  // The frame already looks the way he goes, and not along the road.
  const ride = scale(way, Math.hypot(rider.v, rider.vu))

  const world = bodies(weights)
  const { at, turn, speed, spin, pastAt, pastTurn } = world
  list.forEach(({ name, middle }, i) => world.set(i, started(name, middle), startTurn(name)))
  world.set(board, started("deck", boardMiddle), startTurn("deck"))
  for (let i = 0; i < speed.length; i++) speed[i] = ride[i % 3]!

  const knots = anatomy(start, random(Math.round(rider.s * 100) + 18))
  const bent = joints(world, knots.map(({ joint }) => joint))
  const props = propped(world.count)
  const skin = touching(world, [...flesh, ...planks], ground, props)
  const inner = apart(world, [
    ...pairs.map(([a, b]) => [flesh[index[a]]!, flesh[index[b]]!] as const),
    ...underfoot.map(name => [flesh[index[name]]!, plank] as const)
  ], props)

  // ---- how it begins
  const forward = cross(up, way)
  const jolts = begin()
  function begin(): { readonly shove: Vec; readonly twist: Vec; readonly plank: Vec; readonly whirl: Vec } {
    /** Tip over `ahead` and to the `aside`, turn about the upright, all in radians a second. */
    const twist = (ahead: number, aside: number, about: number) =>
      add(add(scale(forward, ahead), scale(cross(up, right), aside)), scale(up, -about))
    const chance = pick() < 0.5 ? -1 : 1
    switch (rider.cause) {
      case "rock":
        return {
          shove: add(scale(way, -0.06 * rider.v), add(scale(up, 1.5), scale(right, 0.5 * spread()))),
          twist: twist(3.6, 0.9 * chance, 0.8 * chance),
          plank: add(scale(ride, -0.85), scale(up, 1.8)), whirl: twist(9, 2 * spread(), 3 * spread())
        }
      case "rider": {
        const side = Math.abs(rider.vu) > 0.3 ? Math.sign(rider.vu) : chance
        return {
          shove: add(scale(right, 1.3 * side), scale(up, 0.4)), twist: twist(-0.8, 2.9 * side, 1.6 * side),
          plank: add(scale(right, -1.6 * side), scale(up, 0.6)), whirl: twist(0, -5 * side, 5 * spread())
        }
      }
      case "car": {
        // A car beside him pushes him over to the other side. One in front of him does the rest by itself.
        const chest = started("chest", rest.chest)
        const beside = solids.find(solid =>
          solid.kind === "box" && solid.id >= 0 && Math.abs(dot(sub(chest, solid.at), solid.axes[2])) < solid.half[2] &&
          Math.abs(dot(sub(chest, solid.at), solid.axes[0])) < solid.half[0] + 1)
        if (beside?.kind === "box") {
          const side = Math.sign(dot(sub(frame.at, beside.at), right)) || chance
          return {
            shove: add(scale(right, 1.5 * side), scale(up, 0.5)), twist: twist(0.5, 3 * side, 1.4 * side),
            plank: add(scale(right, 0.6 * side), scale(way, 1)), whirl: twist(0, 3 * side, 4 * spread())
          }
        }
        return { shove: [0, 0, 0], twist: twist(1, 0.6 * chance, 0.6 * chance), plank: [0, 0, 0], whirl: [0, 0, 0] }
      }
      case "edge":
      case null: {
        const side = Math.sign(rider.u) || chance
        return {
          shove: add(scale(right, 0.5 * side), scale(way, -0.03 * rider.v)), twist: twist(2, 2.7 * side, 1.6 * side),
          plank: add(scale(ride, -0.3), scale(up, 0.7 + pick())), whirl: twist(4 * pick(), 6 * side, 5 * spread())
        }
      }
      default:
        return rider.cause satisfies never
    }
  }
  /** What a car leaves of the way over its bonnet: until when, over which height, and which way. */
  let over: { readonly until: number; readonly top: number; readonly way: Vec; readonly speed: Vec } | null = null

  /**
   * Something stops the body dead. All of it loses its speed at once, or the limbs would fly off, but what is above
   * the thing goes on over it.
   */
  function struck(body: number, p: Vec, away: Vec, closing: number, by: Hit | null) {
    const { solid, speed: came } = by ?? { solid: null, speed: [0, 0, 0] as const }
    const [sx, sy, sz] = came
    if (body === board) {
      const k = closing + 1.5
      for (let i = 0; i < 3; i++) speed[board * 3 + i]! += away[i]! * k
      speed[board * 3 + 1]! += 0.6
      return
    }
    const stands = solid !== null && solid.id < 0
    const top = solid ? topOf(solid, away) : Infinity
    /** Whoever comes down on top of a thing does not run into it. */
    const lands = stands && away[1] > 0.9
    const low = top - ground.height(p[0], p[2]) < 1.25 && !lands
    // The round top of a stone must not send him into the sky.
    const out = lands ? up : low && stands ? unit([away[0], 0, away[2]]) : away
    // A hand that catches on a post is torn along with him, unless the rest of him comes at the post or over it as well.
    const caught = stands && limbOf[body] !== null && !limbOf.some((limb, b) => {
      if (limb !== null) return false
      const from: Vec = [at[b * 3]!, at[b * 3 + 1]!, at[b * 3 + 2]!]
      const way = unit([speed[b * 3]!, speed[b * 3 + 1]!, speed[b * 3 + 2]!])
      const [x, y, z] = add(from, scale(way, dot(sub(p, from), way)))
      return nearest(solid, x, Math.min(y, top - 0.1), z, new Float64Array(3), 0) < flesh[b]!.radius
    })
    // Once he is on his way over it, only the limb that still hangs back is held up.
    const alone = caught || (stands && low && over !== null)
    const lift = low ? clamp(0.12 * closing, 0.8, stands ? 2 : 4) : 0
    // He turns onto one side on his way over it, or he would come down on his head and stand there.
    const roll = add(scale(cross(out, up), 2.5), scale(out, pick() < 0.5 ? -6 : 6))
    // A stone takes his legs from under him, and the rest of him flies on. A bonnet stops nearly all of him.
    const on = stands ? Math.max(4, closing) : 4
    for (let b = 0; b < board; b++) {
      if (alone && limbOf[b] !== limbOf[body]) continue
      const i = b * 3
      const [x, y, z] = [speed[i]! - sx, speed[i + 1]! - sy, speed[i + 2]! - sz]
      const into = -(x * out[0] + y * out[1] + z * out[2])
      const above = low ? Math.max(0, at[i + 1]! - top + 0.1) : 0
      // A wall of tin throws him back a little, or he would stay leaning on it.
      const keeps = above > 0
        ? Math.min(closing, 1.5 + on * above)
        : low || solid === null ? 0.3 : -Math.min(1.8, 0.1 * closing)
      const lost = Math.max(0, into - keeps)
      const [tx, ty, tz] = [x + out[0] * into, y + out[1] * into, z + out[2] * into]
      const k = Math.max(0, 1 - (0.6 * lost) / (Math.hypot(tx, ty, tz) || 1))
      speed[i] = sx + tx * k - out[0] * (into - lost)
      speed[i + 1] = sy + ty * k - out[1] * (into - lost) + lift
      speed[i + 2] = sz + tz * k - out[2] * (into - lost)
      for (let n = 0; n < 3; n++) spin[i + n] = 0.3 * spin[i + n]! + (above > 0 ? roll[n]! : 0)
    }
    if (low && closing > 8 && !alone) over = { until: clock + 0.35, top, way: scale(out, -1), speed: came }
  }

  // ---- the course of a fall
  let clock = 0
  let shown = 0
  let quiet = 0
  let asleep = false
  let landed: number | null = null
  /** What was solid in the picture before. */
  let known = solids
  let goal: Vec | undefined
  /** The slowest he has been so far. Whoever runs into him does not set him going again. */
  let least = Infinity
  /** How much of its weight the body has laid down on the land, and whether it lies at all: a standing one does not. */
  let weight = 0
  let low = 0
  /** How far the muscles have let go. They do so once he lies and slides no more, or after two seconds. */
  let limp = 0
  const oldAt = at.slice()
  const oldTurn = turn.slice()

  /** What the muscles want now: first to save the head, then nothing much, and nothing at all once he lies. */
  function wishes(): readonly Wish[] {
    if (limp === 1) return knots.map(({ joint }) => ({ goal: null, force: Infinity, most: 2.5 * joint.flesh }))
    const fright = smooth(0, 0.09, clock) * (1 - smooth(0.42, 1.1, clock))
    const awake = (1 - limp) * (1 - 0.95 * smooth(1.6, 2.6, clock))
    return knots.map(({ tone: { goal: [guard, loose], force, most } }) => ({
      goal: typeof guard === "number" ? mix(loose as number, guard, fright) : blend(loose as Turn, guard, fright),
      force: mix(force[1], force[0], fright) * awake,
      most
    }))
  }

  /** The shoulder goes up with the arm. */
  const collars = Object.fromEntries(sides.map(side => {
    const own = after(undo(startTurn("chest")), startTurn(`collar${side}`))
    return [side, { off: after(undo(raised(side, startTurn("chest"), startTurn(`upper${side}`))), own), now: own }]
  })) as Record<Side, { readonly off: Turn; now: Turn }>
  function raised(side: Side, chest: Turn, upper: Turn): Turn {
    const sign = side === "L" ? -1 : 1
    const along = turned(after(undo(chest), upper), limbRest[side].upper.along)
    const raise = Math.max(-0.12, along[1] * 0.42 + 0.1)
    return after(facing(0, 0, -raise * sign), facing(along[2] * 0.22 * sign, 0, 0))
  }
  const turnOf = (b: number): Turn => [turn[b * 4]!, turn[b * 4 + 1]!, turn[b * 4 + 2]!, turn[b * 4 + 3]!]
  function shrug() {
    const kept = 1 - smooth(0, 0.6, clock)
    for (const side of sides) {
      const collar = collars[side]
      const goal = after(raised(side, turnOf(index.chest), turnOf(index[`upper${side}`])), blend(still, collar.off, kept))
      collar.now = blend(collar.now, goal, 1 - Math.exp(-18 * beat))
      const joint = knots.find(({ joint }) => joint.b === index[`upper${side}`])!.joint
      const root = rest[`collar${side}`]
      joint.on = sub(add(root, turned(collar.now, sub(rest[`upper${side}`], root))), list[index.chest]!.middle)
    }
  }

  function advance(ago: number, wish: readonly Wish[]) {
    // The first jolt comes over a tenth of a second and through the hips, so nothing jumps.
    if (clock < jolt) {
      const share = (h / jolt) * (1 - Math.cos((2 * Math.PI * (clock + h / 2)) / jolt))
      const pivot = index.pelvis * 3
      for (let b = 0; b <= board; b++) {
        const i = b * 3
        const { shove, twist, plank, whirl } = jolts
        const arm: Vec = [at[i]! - at[pivot]!, at[i + 1]! - at[pivot + 1]!, at[i + 2]! - at[pivot + 2]!]
        const [move, roll] = b === board ? [plank, whirl] : [add(shove, cross(twist, arm)), twist]
        for (let n = 0; n < 3; n++) {
          speed[i + n]! += move[n]! * share
          spin[i + n]! += roll[n]! * share
        }
      }
    }
    if (over) {
      if (clock > over.until) over = null
      else {
        const { top, way: on, speed: car } = over
        for (let b = 0; b < board; b++) {
          const i = b * 3
          if (at[i + 1]! < top + 0.05) continue
          const going = (speed[i]! - car[0]) * on[0] + (speed[i + 2]! - car[2]) * on[2]
          const more = clamp(2.4 - going, 0, 30 * h)
          speed[i]! += on[0] * more
          speed[i + 2]! += on[2] * more
        }
      }
    }
    world.begin(h)
    props.fade()
    let hit = false
    const most = Math.max(nudge, least)
    skin.find(ago, 5, most, (...blow) => {
      hit = true
      at.set(pastAt)
      turn.set(pastTurn)
      struck(...blow)
    })
    if (hit) {
      world.begin(h)
      skin.find(ago, Infinity, most, () => {})
    }
    // Whatever still slides after two seconds digs in, so that every fall ends in time.
    const firm = 1 + 1.2 * smooth(1.6, 3, clock)
    bent.strain(wish, h)
    for (let round = 0; round < 2; round++) {
      bent.limit()
      inner.part(h)
      bent.hold()
      skin.part(h, firm)
    }
    world.end(h)
    bent.calm(h, 1 - 0.8 * limp)
    settle()
  }

  /** What air, cloth and flesh do to the speeds. */
  function settle() {
    const pressed = Math.min(1.5, skin.pressure(board, h) / (total * 9.81)) * low
    weight += (pressed - weight) * Math.min(1, 25 * h)
    if (landed === null && skin.pressure(trunk.length, h) > 0) landed = clock
    const [sx, , sz] = motion()
    const slides = Math.hypot(sx, sz)
    least = Math.min(least, slides)
    // A body that slides gives way everywhere and not only where it touches, which slows it without rolling it over.
    const cling = slides > 0.05 ? Math.min(1, (4.6 * weight * h) / slides) : 0
    const slow = 1 - smooth(0.25, 1.4, slides)
    const lies = slow * Math.min(1, weight)
    limp = Math.min(1, limp + 6 * lies * h)
    // What lies comes to rest, while an arm or a leg that is up falls as it should, even when it stands on one end.
    // After three seconds everything does.
    const calm = lies * (5 + 45 * smooth(1.8, 3, clock))
    const last = lies * 90 * smooth(2.5, 3, clock)
    const end = smooth(3, 3.4, clock)
    const [x, , z] = goal ? sub(goal, center(at)) : [0, 0, 0]
    const led = ((1 - slow) * lead * h) / Math.max(0.5, Math.hypot(x, z))
    for (let b = 0; b <= board; b++) {
      const i = b * 3
      const mine = 0.3 + (b === board ? 0.5 : 1) * (calm * props.lies(b) + last * Math.max(end, props.touches(b)))
      const k = 1 - mine * h
      const turns = 1 - (mine + 0.6 + (b < trunk.length ? 1.8 * weight : 0)) * h
      for (let n = i; n < i + 3; n++) {
        speed[n]! *= k
        spin[n]! *= turns
      }
      if (b === board) continue
      speed[i]! += x * led - sx * cling
      speed[i + 2]! += z * led - sz * cling
    }
  }

  function doze() {
    let most = 0
    for (let i = 0; i < speed.length; i++) most = Math.max(most, Math.abs(speed[i]!), 0.2 * Math.abs(spin[i]!))
    // One start does not wake him up altogether.
    quiet = Math.max(0, quiet + (most < mix(0.05, 0.3, smooth(2, 3.6, clock)) ? beat : -4 * beat))
    if (clock > 1 && low > 0 && quiet > 0.2) {
      asleep = true
      speed.fill(0)
      spin.fill(0)
      oldAt.set(at)
      oldTurn.set(turn)
    }
  }

  function step(dt: number, solids: readonly Solid[] = [], rules?: Vec) {
    shown += dt
    goal = rules
    if (asleep) {
      // Only something close to him or his board that still moves wakes them up again, be it a car whose nose comes up
      // after it has stopped.
      if (solids.some(solid => nearBy(solid) && stirs(solid))) {
        asleep = false
        quiet = 0
      } else clock = Math.max(clock, shown)
    }
    if (!asleep && dt > 0) skin.gather(known, solids, dt)
    known = solids
    while (!asleep && clock < shown - 1e-9) {
      oldAt.set(at)
      oldTurn.set(turn)
      const wish = wishes()
      shrug()
      const [x, , z] = center(at)
      const top = Math.max(at[index.pelvis * 3 + 1]!, at[index.chest * 3 + 1]!)
      // Whoever still sits after that long leans on something, and may stay there.
      low = Math.max(1 - smooth(0.42, 0.62, top - ground.height(x, z)), smooth(1.8, 2.6, clock))
      for (let n = 0; n < steps; n++) {
        advance(shown - clock - h, wish)
        clock += h
      }
      doze()
    }
    return picture(asleep ? 1 : 1 - (clock - shown) / beat)
  }
  function stirs(solid: Solid) {
    const then = known.find(({ id }) => id === solid.id)
    return then !== undefined && Math.hypot(...moved(then, solid, middle())) > (solid.soft ? 3e-2 : 2e-4)
  }
  function nearBy(solid: Solid) {
    const [from, size] = around(solid)
    return [middle(), plankAt()].some(p => Math.hypot(...sub(p, from)) < size + 1.2)
  }

  // ---- from bodies back to bones
  /** Half of the way from rest to the middle of what each limb can do. */
  const usual = new Map(knots.flatMap(({ joint }) =>
    joint.kind === "ball" ? [[names[joint.b]!, blend(still, swing(joint.along, joint.middle), 0.5)] as const] : []))
  const drawn = new Map<Piece, Turn>()
  let drawnAt = 0
  /**
   * Halfway to a limb. Of the two ways there it is the one by the middle. An arm that lies far behind the back may have
   * to change to the other, and skin takes its time for that.
   */
  function half(before: Turn, limb: Piece, now: Turn): Turn {
    const start = usual.get(limb) ?? still
    const goal = after(start, blend(still, after(undo(after(start, start)), after(undo(before), now)), 0.5))
    const last = drawn.get(limb) ?? goal
    const far = 2 * Math.acos(Math.min(1, Math.abs(goal.reduce((sum, n, i) => sum + n * last[i]!, 0))))
    const near = blend(last, goal, Math.min(1, (14 * (shown - drawnAt)) / Math.max(far, 1e-6)))
    drawn.set(limb, near)
    return after(before, near)
  }
  /** The bones that only follow others, as the ride draws them. */
  const followers = (out: Skeleton): readonly (readonly [Bone, Turn])[] => {
    const q = (bone: Bone) => out.turns[boneIndex[bone]]!
    return sides.flatMap((side): readonly (readonly [Bone, Turn])[] => [
      [`shoulder${side}`, half(q(`collar${side}`), `upper${side}`, q(`upper${side}`))],
      [`elbow${side}`, half(q(`upper${side}`), `fore${side}`, q(`fore${side}`))],
      [`wrist${side}`, wristTurn(side, q(`fore${side}`), q(`hand${side}`))],
      [`fingers${side}`, q(`hand${side}`)],
      [`hip${side}`, half(q("pelvis"), `thigh${side}`, q(`thigh${side}`))],
      [`knee${side}`, half(q(`thigh${side}`), `shin${side}`, q(`shin${side}`))],
      [`toes${side}`, q(`foot${side}`)]
    ])
  }
  const chain: readonly (readonly [bone: Bone, under: Bone])[] = [
    ["waist", "pelvis"], ["ribs", "waist"], ["chest", "ribs"], ["neck", "chest"], ["head", "neck"],
    ...sides.flatMap((side): readonly (readonly [Bone, Bone])[] => [
      [`collar${side}`, "chest"], [`shoulder${side}`, `collar${side}`], [`upper${side}`, `collar${side}`],
      [`elbow${side}`, `upper${side}`], [`fore${side}`, `upper${side}`], [`wrist${side}`, `fore${side}`],
      [`hand${side}`, `fore${side}`], [`fingers${side}`, `hand${side}`], [`hip${side}`, "pelvis"],
      [`thigh${side}`, "pelvis"], [`knee${side}`, `thigh${side}`], [`shin${side}`, `thigh${side}`],
      [`foot${side}`, `shin${side}`], [`toes${side}`, `foot${side}`]
    ])
  ]

  // The ride draws the toes of a raised heel elsewhere, for one. Such differences fade out while the body falls.
  const spare = new Map(followers(start).map(([bone, q]) => [bone, after(undo(q), startTurn(bone))]))
  const aside = chain.map(([bone, under]) =>
    turned(undo(startTurn(under)), sub(start.places[boneIndex[bone]]!, started(under, rest[bone]))))
  const fixed = boardBones.map(name => {
    const back = undo(startTurn("deck"))
    const place = turned(back, sub(start.places[boneIndex[name]]!, start.places[boneIndex.deck]!))
    return { name, turn: after(back, startTurn(name)), place }
  })

  function skeleton(share: number): Skeleton {
    const out: Skeleton = { turns: bones.map(() => still), places: bones.map(name => rest[name]) }
    const placed = (b: number): Vec => {
      const i = b * 3
      return [mix(oldAt[i]!, at[i]!, share), mix(oldAt[i + 1]!, at[i + 1]!, share), mix(oldAt[i + 2]!, at[i + 2]!, share)]
    }
    const lies = (b: number) => {
      const i = b * 4
      return blend([oldTurn[i]!, oldTurn[i + 1]!, oldTurn[i + 2]!, oldTurn[i + 3]!], turnOf(b), share)
    }
    names.forEach((name, i) => { out.turns[boneIndex[name]] = lies(i) })
    const chest = out.turns[boneIndex.chest]!
    for (const side of sides) out.turns[boneIndex[`collar${side}`]] = after(chest, collars[side].now)
    const kept = 1 - smooth(0, 0.6, shown)
    for (const [bone, q] of followers(out)) out.turns[boneIndex[bone]] = after(q, blend(still, spare.get(bone)!, kept))
    drawnAt = shown
    const base = out.turns[boneIndex.pelvis]!
    out.places[boneIndex.pelvis] = add(placed(index.pelvis), turned(base, sub(rest.pelvis, list[index.pelvis]!.middle)))
    chain.forEach(([bone, under], n) => {
      const i = boneIndex[under]
      const from = add(sub(rest[bone], rest[under]), scale(aside[n]!, kept))
      out.places[boneIndex[bone]] = add(out.places[i]!, turned(out.turns[i]!, from))
    })
    const deck = lies(board)
    const root = sub(placed(board), turned(deck, boardMiddle))
    for (const { name, turn, place } of fixed) {
      out.turns[boneIndex[name]] = after(deck, turn)
      out.places[boneIndex[name]] = add(root, turned(deck, place))
    }
    return out
  }

  const center = (values: Float64Array): Vec => {
    const sum = [0, 0, 0]
    for (const name of trunk) for (let n = 0; n < 3; n++) sum[n]! += values[index[name] * 3 + n]! / trunk.length
    return sum as unknown as Vec
  }
  const motion = () => center(speed)
  let held = center(at)
  const begun = held
  const middle = () => held
  const plankAt = (): Vec => [at[board * 3]!, at[board * 3 + 1]!, at[board * 3 + 2]!]

  function picture(share: number): Moment {
    held = add(scale(center(oldAt), 1 - share), scale(center(at), share))
    const { turns, places } = skeleton(share)
    const root = add(frame.at, sub(held, begun))
    const back = undo(frame.turn)
    return {
      frame: { at: root, turn: frame.turn },
      skeleton: { turns: turns.map(q => after(back, q)), places: places.map(p => turned(back, sub(p, root))) }
    }
  }
  const down = () => (landed === null ? null : clock - landed)
  return { step, middle, board: plankAt, speed: motion, down, way }
}
