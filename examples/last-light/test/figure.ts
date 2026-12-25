import type { Story } from "arcadekit/testing"
import type { Course } from "../src/road/courses.ts"
import type { Ground } from "../src/road/ground.ts"
import { place } from "../src/road/road.ts"
import type { Rider } from "../src/ride/contract.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { pilot } from "../src/ride/pilot.ts"
import { planOf } from "../src/ride/plans.ts"
import { skater } from "../src/ride/rival.ts"
import { coast, skate, type Hands } from "../src/ride/skate.ts"
import { add, dot, scale, sub, type Vec } from "../src/world/mesh.ts"
import { random } from "../src/world/noise.ts"
import type { Beside } from "../src/world/rider/beside.ts"
import { boneIndex, deckHeight, rest, type Bone, type Side } from "../src/world/rider/bones.ts"
import { mover, stand, type Moment, type Style } from "../src/world/rider/motion.ts"
import { sides, type Skeleton } from "../src/world/rider/pose.ts"
import { solidsOf, type Solid } from "../src/world/rider/solids.ts"
import { tumble, type Tumble } from "../src/world/rider/tumble.ts"
import { turned, undo } from "../src/world/rider/turn.ts"
import type { RiderState } from "../src/world/scene.ts"
import { at } from "./rides.ts"

// Looks at how a skater stands without a picture: what runs through what, and whether the soles are on the deck.

export const carried = (s: Skeleton, bone: Bone, p: Vec): Vec =>
  add(s.places[boneIndex[bone]]!, turned(s.turns[boneIndex[bone]]!, sub(p, rest[bone])))

/** A round bar whose two ends may differ: a bone, a point and a radius for each. */
type Bar = readonly (readonly [bone: Bone, at: Vec, radius: number])[]
type Bars = Readonly<Record<string, Bar>>

/** The body as thick as its flesh, measured on the drawn one. The clothes give way. */
const across = (bone: Bone, half: number, y: number, z: number, radius: number): Bar =>
  [[bone, [-half, y, z], radius], [bone, [half, y, z], radius]]
const flesh: Bars = {
  hips: across("pelvis", 0.055, 0.93, 0.002, 0.115),
  waist: across("waist", 0.045, 1.1, -0.01, 0.1),
  ribs: across("ribs", 0.05, 1.21, -0.012, 0.105),
  chest: across("chest", 0.055, 1.33, -0.012, 0.115),
  head: [["head", [0, 1.71, -0.06], 0.125], ["head", [0, 1.71, -0.04], 0.125]],
  ...Object.fromEntries(sides.flatMap(side => {
    const out = side === "L" ? -1 : 1
    const at = (bone: "upper" | "fore" | "hand" | "thigh" | "shin" | "foot") => rest[`${bone}${side}`]
    const foot = at("foot")[0]
    return Object.entries<Bar>({
      upper: [
        [`upper${side}`, add(scale(at("upper"), 0.4), scale(at("fore"), 0.6)), 0.045],
        [`upper${side}`, at("fore"), 0.042]
      ],
      fore: [[`fore${side}`, at("fore"), 0.042], [`fore${side}`, at("hand"), 0.027]],
      hand: [[`hand${side}`, at("hand"), 0.028], [`hand${side}`, add(at("hand"), [0.055 * out, -0.075, -0.005]), 0.03]],
      thigh: [[`thigh${side}`, at("thigh"), 0.082], [`thigh${side}`, at("shin"), 0.06]],
      // The half of a thigh that does not grow out of the trunk.
      lap: [[`thigh${side}`, scale(add(at("thigh"), at("shin")), 0.5), 0.07], [`thigh${side}`, at("shin"), 0.06]],
      shin: [[`shin${side}`, at("shin"), 0.058], [`shin${side}`, at("foot"), 0.045]],
      foot: [[`foot${side}`, [foot, 0.045, 0.04], 0.04], [`foot${side}`, [foot, 0.04, -0.1], 0.038]]
    }).map(([name, bar]) => [name + side, bar])
  })),
  deck: [["deck", [0, deckHeight - 0.03, -0.36], 0.03], ["deck", [0, deckHeight - 0.03, 0.36], 0.03]]
}

/** What must not run through what, and by how much flesh may be pressed there. */
const pairs: readonly (readonly [string, string, number])[] = [
  ...sides.flatMap(side => {
    const other = side === "L" ? "R" : "L"
    const legs = [`thigh${side}`, `thigh${other}`, `shin${side}`, `shin${other}`]
    return [
      ...["hips", "waist", "ribs", "chest", "head", ...legs, "deck"]
        .flatMap(part => [[`fore${side}`, part, 0.012], [`hand${side}`, part, 0.012]] as const),
      ...["waist", "ribs", "chest", "head", `thigh${side}`, `thigh${other}`]
        .map(part => [`upper${side}`, part, 0.02] as const),
      // A chest that lies on a thigh flattens both.
      ...["waist", "ribs", "chest"].map(part => [`lap${side}`, part, 0.03] as const),
      [`shin${side}`, `thigh${other}`, 0.015] as const,
      [`shin${side}`, `foot${other}`, 0.012] as const,
      [`lap${side}`, "head", 0] as const,
      [`lap${side}`, `lap${other}`, 0.02] as const,
      [`thigh${side}`, "deck", 0] as const
    ]
  }),
  ["shinL", "shinR", 0.012], ["footL", "footR", 0.004], ["foreL", "foreR", 0.012], ["handL", "foreR", 0.016],
  ["handR", "foreL", 0.016], ["handL", "handR", 0.03], ["hips", "deck", 0]
]

/** How deep one bar lies in another. */
function depth(a: readonly (readonly [Vec, number])[], b: readonly (readonly [Vec, number])[]) {
  const [[a0, r0], [a1, r1], [b0, q0], [b1, q1]] = [a[0]!, a[1]!, b[0]!, b[1]!]
  const [u, v, w] = [sub(a1, a0), sub(b1, b0), sub(a0, b0)]
  const [uu, uv, vv, uw, vw] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)]
  const hold = (n: number) => Math.min(1, Math.max(0, n))
  const slant = uu * vv - uv * uv
  let s = slant > 1e-9 ? hold((uv * vw - vv * uw) / slant) : 0.5
  const t = hold((uv * s + vw) / (vv || 1))
  s = hold((uv * t - uw) / (uu || 1))
  const gap = Math.hypot(...sub(add(a0, scale(u, s)), add(b0, scale(v, t))))
  return r0 + (r1 - r0) * s + q0 + (q1 - q0) * t - gap
}

/** Metres that each pair of parts lies deeper in one another than flesh gives way, worst first. */
export function overlaps(s: Skeleton) {
  const placed = Object.fromEntries(
    Object.entries(flesh)
      .map(([name, bar]) => [name, bar.map(([bone, p, radius]) => [carried(s, bone, p), radius] as const)])
  )
  return pairs
    .map(([a, b, soft]) => ({ pair: `${a} in ${b}`, deep: depth(placed[a]!, placed[b]!) - soft }))
    .filter(({ deep }) => deep > 0)
    .sort((a, b) => b.deep - a.deep)
}

/** The furthest the front of a sole, and the heel of a foot that stands flat, is from the top of the deck. */
export function offDeck(s: Skeleton) {
  const deck = s.turns[boneIndex.deck]!
  const height = (bone: Bone, p: Vec) =>
    turned(undo(deck), sub(carried(s, bone, p), s.places[boneIndex.deck]!))[1] - deckHeight
  return Math.max(...sides.flatMap(side => {
    const [x] = rest[`toes${side}`]
    const front = Math.abs(height(`toes${side}`, [x, 0, -0.17]))
    const back = height(`foot${side}`, [x, 0, 0.05])
    return [front, back < 0 ? -back : 0]
  }))
}
/** How far the end of each shin is from the foot it stands on, in metres. */
export const offFoot = (s: Skeleton) => Math.max(...sides.map((side: Side) =>
  Math.hypot(...sub(carried(s, `shin${side}`, rest[`foot${side}`]), s.places[boneIndex[`foot${side}`]]!))))

/** What the picture knows of a skater in the rules. */
const told = (r: Rider, since: number | null): RiderState => ({
  s: r.s, u: r.u, v: r.v, vu: r.vu, steer: r.steer, tuck: r.tuck, slide: r.slide, side: r.side, carve: r.carve,
  strain: r.strain, sway: r.sway, fallen: null, cause: null, finished: since
})

/** A whole ride with the pilot at the controls, then a few seconds of rolling out behind the line. */
export function* ridden(course: Course, effort: number, lane: number): Generator<RiderState> {
  const { start } = planOf(course)
  let r = skater(course.start, start.player, start.speed)
  while (r.s < course.finish) {
    r = skate(course.road, r, pilot(course.road, r, { effort, lane, obstacles: [] }), 1 / 60)
    yield told(r, null)
  }
  for (let tick = 0; tick < 420; tick++) {
    r = coast(course.road, r, course.stop, lane, 1 / 60)
    yield told(r, tick / 60)
  }
}

/** Somebody who changes his mind all the time, so that every pose meets every other one. */
export function* fidgeted(course: Course, seed: number, seconds: number): Generator<RiderState> {
  const pick = random(seed)
  let r = skater(course.start, 0, 20)
  let hands: Hands = { steer: 0, tuck: 0, slide: false }
  for (let tick = 0; tick < seconds * 60; tick++) {
    if (pick() < 0.045) {
      const side = pick() < 0.5 ? -1 : 1
      hands = { steer: pick() * 2 - 1, tuck: pick() < 0.55 ? 1 : 0, slide: pick() < 0.4, side }
    }
    r = skate(course.road, r, hands, 1 / 60)
    const knocked = pick() < 0.002
    r = { ...r, u: Math.max(-3, Math.min(3, r.u)), v: Math.max(9, r.v), sway: knocked ? 0.8 : r.sway, pushed: 1 }
    yield told(r, null)
  }
}

/** The player of a ride as he is drawn after each tick, on his board and off it, with the cars and all else `near` him. */
export function* drawn(story: Story.Story, course: Course, land: Ground, style: Style, near: Beside = () => []) {
  const mind = mover(course.road, style)
  let moment: Moment | undefined
  let body: Tumble | undefined
  let before: readonly Solid[] = []
  for (;;) {
    const now = at(story)
    const { player, rival, cars } = sceneOf(pick => pick(now), now, course, "1")
    const solids = solidsOf(course.road, cars, near(place(course.road, player.s, player.u)))
    if (moment && player.fallen !== null) body ??= tumble(land, stand(moment), moment.frame, player, before)
    moment = body ? body.step(1 / 60, solids) : mind.step(player, moment ? 1 / 60 : 0, !moment, cars, rival)
    before = solids
    yield { moment, bones: stand(moment), solids, lies: body && land.near(body.middle()[0], body.middle()[2]) }
    story.tick()
  }
}
