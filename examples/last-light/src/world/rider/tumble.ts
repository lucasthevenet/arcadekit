import type { Ground } from "../../road/ground.ts"
import { halfWidth, smooth } from "../../road/road.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import { random } from "../noise.ts"
import type { RiderState } from "../scene.ts"
import { axle, boneIndex, bones, rest, track, wheelRadius, type Bone } from "./bones.ts"
import type { Frame, Moment } from "./motion.ts"
import { lay, limbRest, sides, wristTurn, type Skeleton } from "./pose.ts"
import { after, align, beside, blend, still, swing, turned, undo, type Turn } from "./turn.ts"

// A fall is display only: the rules have already ended the ride. The body is a handful of heavy points held together
// by rods, which is enough to throw it, roll it and let it slide to rest on the real ground.

const pointNames = [
  "thighL", "thighR", "upperL", "upperR", "neck", "crown", "foreL", "foreR", "handL", "handR",
  "shinL", "shinR", "footL", "footR", "tipL", "tipR"
] as const
type Name = (typeof pointNames)[number]
const index = Object.fromEntries(pointNames.map((name, i) => [name, i])) as Record<Name, number>

/** Where a point sits on the resting body, on which bone, how far its flesh reaches, and its weight. */
const points: Record<Name, readonly [bone: Bone, at: Vec, radius: number, mass: number]> = {
  thighL: ["pelvis", rest.thighL, 0.105, 11],
  thighR: ["pelvis", rest.thighR, 0.105, 11],
  upperL: ["chest", rest.upperL, 0.085, 9],
  upperR: ["chest", rest.upperR, 0.085, 9],
  neck: ["chest", rest.neck, 0.085, 7],
  crown: ["head", [0, 1.665, 0], 0.132, 5.5],
  foreL: ["foreL", rest.foreL, 0.045, 2],
  foreR: ["foreR", rest.foreR, 0.045, 2],
  handL: ["handL", rest.handL, 0.04, 1.4],
  handR: ["handR", rest.handR, 0.04, 1.4],
  shinL: ["shinL", rest.shinL, 0.066, 5],
  shinR: ["shinR", rest.shinR, 0.066, 5],
  footL: ["footL", rest.footL, 0.052, 2.5],
  footR: ["footR", rest.footR, 0.052, 2.5],
  tipL: ["footL", [rest.toesL[0], 0.03, -0.12], 0.034, 0.8],
  tipR: ["footR", [rest.toesR[0], 0.03, -0.12], 0.034, 0.8]
}

/** Two points stay between `least` and `most` of the distance they have in the resting body. */
type Rod = readonly [a: Name, b: Name, least: number, most: number]
const rods: readonly Rod[] = [
  ["thighL", "thighR", 1, 1],
  ["upperL", "upperR", 1, 1],
  ["upperL", "neck", 1, 1],
  ["upperR", "neck", 1, 1],
  ["neck", "crown", 1, 1],
  ["thighL", "neck", 0.8, 1.01],
  ["thighR", "neck", 0.8, 1.01],
  ["thighL", "upperL", 0.72, 1.06],
  ["thighR", "upperR", 0.72, 1.06],
  ["thighL", "upperR", 0.76, 1.05],
  ["thighR", "upperL", 0.76, 1.05],
  ["crown", "upperL", 0.8, 1.14],
  ["crown", "upperR", 0.8, 1.14],
  ["crown", "thighL", 0.74, 1.02],
  ["crown", "thighR", 0.74, 1.02],
  ...sides.flatMap((s): readonly Rod[] => [
    [`upper${s}`, `fore${s}`, 1, 1],
    [`fore${s}`, `hand${s}`, 1, 1],
    [`thigh${s}`, `shin${s}`, 1, 1],
    [`shin${s}`, `foot${s}`, 1, 1],
    [`foot${s}`, `tip${s}`, 1, 1],
    [`shin${s}`, `tip${s}`, 0.9, 1.08],
    [`upper${s}`, `hand${s}`, 0.32, 0.99],
    [`thigh${s}`, `foot${s}`, 0.4, 0.99],
    [`shin${s}`, `upper${s}`, 0.24, 1.08],
    [`crown`, `hand${s}`, 0.42, 9],
    [`crown`, `shin${s}`, 0.26, 9]
  ]),
  ["shinL", "shinR", 0.7, 3.6],
  ["footL", "footR", 0.6, 4.4],
  ["handL", "handR", 0.12, 9],
  ["handL", "thighL", 0.35, 9],
  ["handR", "thighR", 0.35, 9]
]

/** What a frightened body reaches for at first: arms round the head, knees up. Shares of the resting distance. */
const brace: readonly (readonly [a: Name, b: Name, share: number])[] = [
  ["crown", "handL", 0.42], ["crown", "handR", 0.42],
  ["upperL", "shinL", 0.62], ["upperR", "shinR", 0.55],
  ["thighL", "footL", 0.62], ["thighR", "footR", 0.72]
]

const boardBones = ["deck", "nose", "tail", "wheel0", "wheel1", "wheel2", "wheel3"] as const
/** The board tumbles as its wheels and its two ends. */
const plankPoints: readonly Vec[] = [
  [-track, 0, -axle], [track, 0, -axle], [-track, 0, axle], [track, 0, axle], [0, 0.125, -0.47], [0, 0.125, 0.47]
]

/** A knee folds forward and an elbow back. */
const limbs = [["thigh", "shin", "foot", 1], ["upper", "fore", "hand", -1]] as const

interface Cloud {
  readonly place: Vec[]
  readonly speed: Vec[]
}

export interface Tumble {
  /** Move on by `dt` seconds. The bones come back in the last frame of the ride, which goes along with the body. */
  readonly step: (dt: number) => Moment
  /** The middle of the body, and how fast it moves. */
  readonly middle: () => Vec
  readonly speed: () => Vec
  readonly way: Vec
}

export function tumble(ground: Ground, start: Skeleton, frame: Frame, rider: RiderState): Tumble {
  const pick = random(Math.round(rider.s * 100) + 17)
  const spread = () => pick() * 2 - 1
  const carried = (s: Skeleton, bone: Bone, p: Vec): Vec =>
    add(s.places[boneIndex[bone]]!, turned(s.turns[boneIndex[bone]]!, sub(p, rest[bone])))
  const way = turned(frame.turn, [0, 0, -1])
  const right = turned(frame.turn, [1, 0, 0])
  const up: Vec = [0, 1, 0]
  const ride = add(scale(way, rider.v), scale(right, rider.vu))

  // ---- how it begins: the feet stop first, so the body goes over them
  const kicks = {
    edge: { keep: 0.92, trip: 0.5, lift: 1.3, aside: 0.5 },
    rock: { keep: 0.86, trip: 0.7, lift: 2.1, aside: 0.4 },
    car: { keep: 0.3, trip: -0.5, lift: 3.4, aside: 1.6 },
    rider: { keep: 0.94, trip: 0.3, lift: 0.9, aside: 2.2 }
  } as const
  const kick = kicks[rider.cause ?? "edge"]
  const lean = spread() * kick.aside + rider.vu * 0.3
  const names = pointNames.map(name => points[name])
  const body: Cloud = {
    place: names.map(([bone, at]) => carried(start, bone, at)),
    speed: names.map(([bone, at]) => {
      const high = sub(carried(start, bone, at), frame.at)[1]
      const pace = kick.keep + kick.trip * 0.4 * (high - 0.55)
      return add(add(scale(ride, pace), scale(up, kick.lift * (0.7 + 0.5 * pick()))), scale(right, lean * (0.4 + high)))
    })
  }
  const spin = spread()
  const plank: Cloud = {
    place: plankPoints.map(p => carried(start, "deck", p)),
    speed: plankPoints.map(p => {
      const climb = 0.3 + 0.9 * pick() + (p[0] > 0 ? 1.3 * spin : 0)
      return add(add(scale(ride, 0.9 + 0.04 * spread()), scale(up, climb)), scale(right, p[2] * 3 * spin - lean * 0.8))
    })
  }
  const bodyRods = rods.map(([a, b, least, most]) => {
    const size = Math.hypot(...sub(points[a][1], points[b][1]))
    // The pose it starts from may already go past a limit. That limit opens as far as it must.
    const now = Math.hypot(...sub(body.place[index[a]]!, body.place[index[b]]!))
    const free = least !== most
    const [short, long] = free ? [Math.min(size * least, now), Math.max(size * most, now)] : [size, size]
    return [index[a], index[b], short, long] as const
  })
  const bracing = brace.map(([a, b, share]) => {
    const size = Math.hypot(...sub(points[a][1], points[b][1]))
    return [index[a], index[b], size * share] as const
  })
  const plankRods = plankPoints.flatMap((p, a) =>
    plankPoints.slice(a + 1).map((q, i) => {
      const size = Math.hypot(...sub(p, q))
      return [a, a + 1 + i, size, size] as const
    })
  )
  const masses = names.map(([, , , mass]) => mass)
  const radii = names.map(([, , radius]) => radius)
  const center = (list: readonly Vec[]) =>
    scale(add(add(list[index.thighL]!, list[index.thighR]!), scale(list[index.neck]!, 2)), 0.25)
  const middle = () => center(body.place)
  const begun = middle()
  let clock = 0

  /** The ground below each point as a plane, looked up once for a picture. */
  const floors = (cloud: Cloud) =>
    cloud.place.map(([x, , z]) => {
      const e = 0.12
      const y = ground.height(x, z)
      const normal = unit([(y - ground.height(x + e, z)) / e, 1, (y - ground.height(x, z + e)) / e])
      return { at: [x, y, z] as Vec, normal, road: Math.abs(ground.near(x, z).u) < halfWidth }
    })

  type Rod = readonly [a: number, b: number, short: number, long: number]
  function hold(cloud: Cloud, rods: readonly Rod[], weigh: (i: number) => number) {
    for (const [a, b, least, most] of rods) {
      const [p, q] = [cloud.place[a]!, cloud.place[b]!]
      const line = sub(q, p)
      const d = Math.hypot(...line) || 1e-6
      const over = d - Math.min(most, Math.max(least, d))
      if (over === 0) continue
      const [wa, wb] = [1 / weigh(a), 1 / weigh(b)]
      const k = over / d / (wa + wb)
      cloud.place[a] = add(p, scale(line, k * wa))
      cloud.place[b] = sub(q, scale(line, k * wb))
    }
  }

  function advance(
    cloud: Cloud,
    planes: ReturnType<typeof floors>,
    h: number,
    weigh: (i: number) => number,
    reach: (i: number) => number,
    grip: (road: boolean) => number,
    tie: () => void
  ) {
    const past = cloud.place.slice()
    const energy = () => cloud.speed.reduce((sum, v, i) => sum + dot(v, v) * weigh(i), 0)
    cloud.speed.forEach((v, i) => {
      cloud.speed[i] = add(scale(v, 1 - 0.05 * h - 0.004 * Math.hypot(...v) * h), [0, -9.81 * h, 0])
      cloud.place[i] = add(cloud.place[i]!, scale(cloud.speed[i]!, h))
    })
    const most = energy()
    for (let round = 0; round < 3; round++) {
      tie()
      planes.forEach(({ at, normal, road }, i) => {
        const p = cloud.place[i]!
        const depth = reach(i) - dot(sub(p, at), normal)
        if (depth <= 0) return
        const lifted = add(p, scale(normal, depth))
        const moved = sub(lifted, past[i]!)
        const slide = sub(moved, scale(normal, dot(moved, normal)))
        const length = Math.hypot(...slide)
        const stop = length < 1e-7 ? 0 : Math.min(1, (grip(road) * depth) / length)
        cloud.place[i] = sub(lifted, scale(slide, stop))
      })
    }
    cloud.place.forEach((p, i) => {
      cloud.speed[i] = scale(sub(p, past[i]!), 1 / h)
    })
    // Joints that fight each other or the ground may slow a body down, but they never throw it.
    const calm = Math.sqrt(Math.min(1, most / (energy() || 1)))
    if (calm < 1) cloud.speed.forEach((v, i) => { cloud.speed[i] = scale(v, calm) })
  }

  /** A knee opens forward and an elbow back, whatever the ground does to them. */
  function hinges(firm: number) {
    const p = body.place
    const across = unit(sub(p[index.thighR]!, p[index.thighL]!))
    const tall = sub(p[index.neck]!, scale(add(p[index.thighL]!, p[index.thighR]!), 0.5))
    const front = unit(cross(tall, across))
    for (const side of sides) {
      for (const [first, second, end, sign] of limbs) {
        const [a, b, c] = [`${first}${side}`, `${second}${side}`, `${end}${side}`] as [Name, Name, Name]
        const middle = scale(add(p[index[a]]!, p[index[c]]!), 0.5)
        const off = dot(sub(p[index[b]]!, middle), front) * sign
        if (off >= 0.01) continue
        const [wa, wb, wc] = [1 / masses[index[a]]!, 1 / masses[index[b]]!, 1 / masses[index[c]]!]
        const push = scale(front, ((0.01 - off) * firm * sign) / (wb + (wa + wc) / 4))
        p[index[b]] = add(p[index[b]]!, scale(push, wb))
        p[index[a]] = sub(p[index[a]]!, scale(push, wa / 2))
        p[index[c]] = sub(p[index[c]]!, scale(push, wc / 2))
      }
    }
  }

  // ---- from points back to bones
  const outs: Record<string, Vec> = {}
  function read(): { readonly turns: Record<string, Turn>; readonly places: Record<string, Vec> } {
    const p = (name: Name) => body.place[index[name]]!
    const hips = scale(add(p("thighL"), p("thighR")), 0.5)
    const yoke = scale(add(p("upperL"), p("upperR")), 0.5)
    const spine = unit(sub(p("neck"), hips))
    const stand = (across: Vec) => {
      const x = unit(across)
      return align([1, 0, 0], [0, 1, 0], x, beside(spine, x))
    }
    const pelvis = stand(sub(p("thighR"), p("thighL")))
    const chest = stand(sub(p("upperR"), p("upperL")))
    const tall = unit(sub(p("crown"), p("neck")))
    const head = after(swing(turned(chest, unit(sub(points.crown[1], rest.neck))), tall), chest)
    const turns: Record<string, Turn> = { pelvis, chest, head }
    const places: Record<string, Vec> = {
      pelvis: add(hips, turned(pelvis, sub(rest.pelvis, scale(add(rest.thighL, rest.thighR), 0.5)))),
      chest: add(yoke, turned(chest, sub(rest.chest, scale(add(rest.upperL, rest.upperR), 0.5))))
    }
    const front = turned(blend(pelvis, chest, 0.5), [0, 0, -1])
    for (const side of sides) {
      const at = limbRest[side]
      for (const [first, second, end, sign] of limbs) {
        const [a, b, c] = [p(`${first}${side}`), p(`${second}${side}`), p(`${end}${side}`)]
        const line = unit(sub(c, a))
        const off = sub(b, scale(add(a, c), 0.5))
        // A straight limb does not say which way it would fold, so it keeps what it last said.
        const known = outs[first + side] ?? scale(front, sign)
        const out = beside(add(off, scale(known, 0.03)), line)
        outs[first + side] = out
        turns[first + side] = lay(at[first], unit(sub(b, a)), out)
        turns[second + side] = lay(at[second], unit(sub(c, b)), out)
        places[first + side] = a
        places[second + side] = b
        places[end + side] = c
      }
      turns[`hand${side}`] = turns[`fore${side}`]!
      const [ankle, tip] = [p(`foot${side}`), p(`tip${side}`)]
      const sole = unit(sub(points[`tip${side}`][1], rest[`foot${side}`]))
      const shin = turns[`shin${side}`]!
      turns[`foot${side}`] = after(swing(turned(shin, sole), unit(sub(tip, ankle))), shin)
    }
    const [a, b, c, d] = plank.place as [Vec, Vec, Vec, Vec]
    const across = unit(add(sub(b, a), sub(d, c)))
    const ahead = beside(add(sub(a, c), sub(b, d)), across)
    turns["deck"] = align([1, 0, 0], [0, 0, -1], across, ahead)
    places["deck"] = scale(add(add(a, b), add(c, d)), 0.25)
    return { turns, places }
  }
  // The points know less than the pose did. What they miss at the start fades out while the body falls.
  const first = read()
  const missing = Object.fromEntries(
    Object.entries(first.turns).map(([name, q]) => [name, after(undo(q), start.turns[boneIndex[name as Bone]]!)])
  )

  function skeleton(): Skeleton {
    const { turns: seen, places } = read()
    const fade = smooth(0, 0.7, clock)
    const turn = (name: string) => {
      return after(seen[name]!, name === "deck" ? missing[name]! : blend(missing[name]!, still, fade))
    }
    const out = { turns: bones.map(() => still), places: bones.map(name => rest[name]) }
    const set = (name: Bone, q: Turn, at: Vec) => {
      out.turns[boneIndex[name]] = q
      out.places[boneIndex[name]] = at
    }
    const pelvis = turn("pelvis")
    const chest = turn("chest")
    set("pelvis", pelvis, places["pelvis"]!)
    set("waist", blend(pelvis, chest, 0.3), carried(out, "pelvis", rest.waist))
    set("ribs", blend(pelvis, chest, 0.68), carried(out, "waist", rest.ribs))
    set("chest", chest, places["chest"]!)
    const head = turn("head")
    set("neck", blend(chest, head, 0.42), body.place[index.neck]!)
    set("head", head, carried(out, "neck", rest.head))
    for (const side of sides) {
      const limb = (name: "upper" | "fore" | "hand" | "thigh" | "shin" | "foot") => {
        set(`${name}${side}`, turn(name + side), places[name + side]!)
        return out.turns[boneIndex[`${name}${side}`]]!
      }
      const [upper, fore, hand] = [limb("upper"), limb("fore"), limb("hand")]
      const [thigh, shin, foot] = [limb("thigh"), limb("shin"), limb("foot")]
      const at = (name: string) => places[name + side]!
      set(`collar${side}`, chest, carried(out, "chest", rest[`collar${side}`]))
      set(`shoulder${side}`, blend(chest, upper, 0.5), at("upper"))
      set(`elbow${side}`, blend(upper, fore, 0.5), at("fore"))
      set(`wrist${side}`, wristTurn(side, fore, hand), at("hand"))
      set(`fingers${side}`, hand, carried(out, `hand${side}`, rest[`fingers${side}`]))
      set(`hip${side}`, blend(pelvis, thigh, 0.5), at("thigh"))
      set(`knee${side}`, blend(thigh, shin, 0.5), at("shin"))
      set(`toes${side}`, foot, carried(out, `foot${side}`, rest[`toes${side}`]))
    }
    const deck = turn("deck")
    for (const name of boardBones) set(name, deck, places["deck"]!)
    return out
  }

  function step(dt: number) {
    if (dt > 0) {
      const [floor, lane] = [floors(body), floors(plank)]
      const count = Math.max(1, Math.ceil(dt * 420))
      const h = dt / count
      // Whatever still slides after three seconds digs in, so that every fall ends in time.
      const late = smooth(1.4, 3.6, clock)
      // A folded body must not snap open, so the joints find their proper side bit by bit.
      const firm = 0.004 + 0.25 * smooth(0.1, 0.8, clock)
      const tight = 0.016 * (1 - smooth(0.5, 1.6, clock))
      for (let n = 0; n < count; n++) {
        advance(body, floor, h, i => masses[i]!, i => radii[i]!, road => (road ? 0.62 : 0.85) + late * 0.7, () => {
          for (const [a, b, size] of bracing) {
            const line = sub(body.place[b]!, body.place[a]!)
            const d = Math.hypot(...line) || 1e-6
            const [wa, wb] = [1 / masses[a]!, 1 / masses[b]!]
            const pull = scale(line, (tight * (d - size)) / d / (wa + wb))
            body.place[a] = add(body.place[a]!, scale(pull, wa))
            body.place[b] = sub(body.place[b]!, scale(pull, wb))
          }
          hold(body, bodyRods, i => masses[i]!)
          hinges(firm)
        })
        const rolling = (road: boolean) => (road ? 0.22 : 0.5) + late * 0.8
        advance(plank, lane, h, () => 1, () => wheelRadius, rolling, () => hold(plank, plankRods, () => 1))
      }
      clock += dt
    }
    const { turns, places } = skeleton()
    const at = add(frame.at, sub(middle(), begun))
    const back = undo(frame.turn)
    return {
      frame: { at, turn: frame.turn },
      skeleton: { turns: turns.map(q => after(back, q)), places: places.map(p => turned(back, sub(p, at))) }
    }
  }
  return { step, middle, speed: () => center(body.speed), way }
}
