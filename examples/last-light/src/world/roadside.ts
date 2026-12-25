import { crown, halfWidth, mix, place, smooth } from "../road/road.ts"
import {
  chevron,
  fencePost,
  fenceWires,
  gate,
  hooks,
  marker,
  pennant,
  pole,
  railPost,
  speedLimit,
  warning
} from "./furniture.ts"
import type { Builder } from "./lettering.ts"
import type { Base, Layer } from "./layer.ts"
import { add, builder, Kind, scale, sub, unit, type Mesh, type Surface, type Vec } from "./mesh.ts"
import { random } from "./noise.ts"
import { standing, upright, type Copy, type SolidPipelines } from "./solid.ts"
import { stack } from "./stack.ts"
import type { Site } from "./themes.ts"
import type { Sign } from "./verge.ts"
import { downwind } from "./wild.ts"
import { wires, type Wire } from "./wires.ts"

/** The section of a guard rail: how far it stands towards the road, and how high above its middle. */
const wave = [
  [0, 0.155],
  [0.02, 0.13],
  [0.08, 0.1],
  [0.08, 0.055],
  [0.02, 0.018],
  [0.02, -0.018],
  [0.08, -0.055],
  [0.08, -0.1],
  [0.02, -0.13],
  [0, -0.155]
] as const

const meshOf = (sign: Sign): Mesh => {
  switch (sign.kind) {
    case "bend":
    case "winding":
      return warning(sign.kind, sign.side, sign.advice)
    case "chevron":
      return chevron(sign.side)
    case "limit":
      return speedLimit()
    default:
      return sign satisfies never
  }
}

/** What people put beside the road: poles and their wires, rails, signs, posts and fences. */
export async function roadside(base: Base, { course, ground, verge }: Site, solid: SolidPipelines): Promise<Layer> {
  const { road, start, finish } = course
  const { rails, signs, poles, reflectors, fences } = verge
  const hung: Wire[] = []

  /** Where a thing stands whose foot is `u` metres from the middle of the road. */
  const foot = (s: number, u: number): Vec => {
    const [x, , z] = place(road, s, u)
    return [x, ground.height(x, z), z]
  }

  // Small things of one stretch of road become a single mesh, so a hundred posts cost a handful of draws.
  const block = 48
  const blocks = new Map<number, { readonly at: Vec; readonly mesh: Builder }>()
  const blockAt = (s: number) => {
    const key = Math.floor(s / block)
    let found = blocks.get(key)
    if (!found) blocks.set(key, (found = { at: place(road, (key + 0.5) * block, 0) as Vec, mesh: builder() }))
    return found
  }
  const put = (mesh: Mesh, s: number, at: Vec, turn = 0) => {
    const into = blockAt(s)
    into.mesh.place(mesh, sub(at, into.at), road.at(s).heading + turn)
  }

  const railAt = halfWidth + 1.05
  const steel: Surface = { color: [0.44, 0.45, 0.46], rough: 0.42, kind: Kind.metal }
  const postOfRail = railPost()
  for (const { stretch: [a, b], side } of rails) {
    for (let from = a; from < b; ) {
      const to = Math.min(b, (Math.floor(from / block) + 1) * block)
      const into = blockAt(from)
      const rows = Array.from({ length: Math.ceil(to - from) + 1 }, (_, i) => {
        const s = Math.min(to, from + i)
        // Both ends turn away from the road and go down into the ground.
        const end = 1 - smooth(0, 5, Math.min(s - a, b - s))
        return wave.map(([towards, y]) =>
          sub(place(road, s, side * (railAt - towards + 0.7 * end), 0.6 + y - 0.62 * end) as Vec, into.at)
        )
      })
      into.mesh.sheet(rows, steel, { flip: side > 0 })
      from = to
    }
    for (let s = a + 3; s < b - 2; s += 2) {
      put(postOfRail, s, place(road, s, side * railAt, 0) as Vec, side > 0 ? Math.PI : 0)
    }
  }

  for (const sign of signs) put(meshOf(sign), sign.s, foot(sign.s, sign.u), sign.turn)
  const reflector = marker()
  for (const { s, u } of reflectors) put(reflector, s, foot(s, u))

  const [stout, thin] = [fencePost(true), fencePost(false)]
  for (const { stretch: [a, b], u } of fences) {
    let last: Vec | undefined
    for (let s = a, i = 0; s <= b; s += 3.2, i++) {
      const at = foot(s, u)
      put(i % 6 ? thin : stout, s, at)
      if (last) {
        for (const y of fenceWires) {
          hung.push({ start: add(last, [0, y, 0]), end: add(at, [0, y, 0]), radius: 0.0024, sag: 0.03 })
        }
      }
      last = at
    }
  }

  // The start is a line, the finish a chequered one under a gate.
  const paint: Surface = { color: [0.6, 0.6, 0.57], rough: 0.65 }
  const stripe = (s: number, long: number, from: number, to: number) => {
    const into = blockAt(s)
    const rows = [s, s + long].map(at =>
      Array.from({ length: 5 }, (_, i) => {
        const u = mix(from, to, i / 4)
        return sub(place(road, at, u, crown(u) + 0.008) as Vec, into.at)
      })
    )
    into.mesh.sheet(rows, paint)
  }
  const edge = halfWidth - 0.32
  stripe(start, 0.35, -edge, edge)
  const checks = 14
  const wide = (2 * edge) / checks
  for (let row = 0; row < 3; row++) {
    for (let i = row % 2; i < checks; i += 2) stripe(finish + row * wide, wide, -edge + i * wide, -edge + (i + 1) * wide)
  }
  const streamer = pennant()
  const lee = downwind(course)
  for (const [s, u] of [[start, 4.6], [finish - 9, 5], [finish - 18, 5]] as const) {
    for (const side of [-u, u]) put(streamer, s, foot(s, side), lee - road.at(s).heading)
  }
  put(gate(halfWidth + 1.5), finish + wide, place(road, finish + wide, 0) as Vec)

  // Each pole looks along the wires, half way between those to its neighbours, and leans a little.
  const luck = random(17)
  const feet = poles.map(({ s, u }) => foot(s, u))
  const masts = feet.map((at, i): Copy => {
    const way = unit(sub(feet[Math.min(feet.length - 1, i + 1)]!, feet[Math.max(0, i - 1)]!))
    const tint = scale([1, 0.98, 0.95], 0.85 + 0.3 * luck())
    const lean = unit([0.05 * (luck() - 0.5), 1, 0.05 * (luck() - 0.5)])
    return { ...upright(at, Math.atan2(way[0], -way[2]), 1, tint), y: lean }
  })
  const hook = ({ at, x, y }: Copy, [across, up]: (typeof hooks)[number]) => add(at, add(scale(x, across), scale(y, up)))
  masts.slice(1).forEach((mast, i) => {
    for (const point of hooks) {
      const [from, to] = [hook(masts[i]!, point), hook(mast, point)]
      const span = Math.hypot(...sub(to, from))
      hung.push({ start: from, end: to, radius: point[2], sag: span * span * (point[1] > 9 ? 0.00042 : 0.00036) })
    }
  })

  return stack([
    ...[false, true].map(drum => {
      const copies = masts.filter((_, i) => (i % 4 === 2) === drum)
      return standing(base, solid, `pole ${drum}`, [{ mesh: pole(drum), until: 600 }], copies, { radius: 11 })
    }),
    ...[...blocks].map(([key, { at, mesh }]) => {
      const detail = [{ mesh: mesh.build(), until: 500 }]
      return standing(base, solid, `roadside ${key}`, detail, [upright(at)], { radius: block * 0.62 + 8 })
    }),
    await wires(base, hung)
  ])
}
