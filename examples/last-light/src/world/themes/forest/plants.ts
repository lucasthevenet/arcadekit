import type { Course } from "../../../road/courses.ts"
import { crown, halfWidth, mix } from "../../../road/road.ts"
import { layers, own } from "../../materials.ts"
import { builder, unit, type Vec } from "../../mesh.ts"
import { noise, random } from "../../noise.ts"
import type { Copy, Crowd, Detail, Reach, Skin } from "../../solid.ts"
import type { Site } from "../../themes.ts"
import { crowds, scatter, stand, type Spot } from "../../wild.ts"
import bark from "./bark.wgsl?raw"
import { conifer, fern, type Conifer } from "./boughs.ts"
import litter from "./litter.wgsl?raw"
import sprays from "./sprays.wgsl?raw"
import { trunkDetail, type Trunk } from "./trunk.ts"
import wood from "./wood.wgsl?raw"

export const paints = { bark, litter, sprays }

const layerOf = (name: keyof typeof paints) => own(paints).find(paint => paint.name === name)!.layer
const code = `const SPRAYS = ${layerOf("sprays")}; const CLOUDS = ${layers.indexOf("marks")};\n${wood}`
const trunkSkin: Skin = { code, fragment: "trunk" }
const greenSkin: Skin = { code, fragment: "green", cut: "cut_green" }
const strewnSkin: Skin = { code, fragment: "strewn" }

const needles = { deep: [0.014, 0.024, 0.009], rim: [0.06, 0.1, 0.022] } as const
const fresh = { deep: [0.02, 0.034, 0.01], rim: [0.085, 0.135, 0.026] } as const

/** The oldest trees, thin ones first: a trunk, and the crown it carries. */
const giants: readonly { readonly trunk: Trunk; readonly crown: Conifer }[] = [
  { seed: 5, thick: 0.62, tall: 38, base: 8, reach: 3.5 },
  { seed: 11, thick: 0.95, tall: 44, base: 11, reach: 4.2 },
  { seed: 31, thick: 1.35, tall: 49, base: 15, reach: 5, burnt: true },
  { seed: 47, thick: 1.8, tall: 53, base: 13, reach: 5.4 }
].map(({ seed, thick, tall, base, reach, burnt = false }) => ({
  trunk: { seed, thick, tall, burnt },
  crown: { seed, tall: tall + 1.5, base, reach, step: 0.38, thick: 0, ...needles }
}))

/** Young trees and those that never found the light, small ones first. */
const young: readonly Conifer[] = [
  { seed: 2, tall: 2.6, base: 0.25, reach: 0.95, step: 0.075, thick: 0.045, ...fresh },
  { seed: 7, tall: 5.6, base: 0.5, reach: 1.6, step: 0.11, thick: 0.085, ...fresh },
  { seed: 13, tall: 10.5, base: 1.2, reach: 2.3, step: 0.17, thick: 0.15, ...needles },
  { seed: 17, tall: 21, base: 2.6, reach: 3.1, step: 0.25, thick: 0.27, ...needles }
]

/** How far beside the road the inside of a bend must stay open, so that two seconds of road can be seen around it. */
const opening = ({ road }: Course, { s, u }: { readonly s: number; readonly u: number }) => {
  let sharpest = 0
  for (let ahead = -24; ahead <= 24; ahead += 8) {
    sharpest = Math.max(sharpest, road.curvature(Math.min(road.length, Math.max(0, s + ahead))) * Math.sign(u))
  }
  return 44 ** 2 * sharpest * 0.125
}

/** Places for trees where the road ends, so that nobody looks out of the wood along it. */
function beyond({ course: { road }, ground }: Site, seed: number, gap: number): readonly Spot[] {
  const luck = random(seed)
  const kept: Spot[] = []
  for (const [end, way] of [[0, -1], [road.length, 1]] as const) {
    const { x: x0, z: z0, heading } = road.at(end)
    const [sin, cos] = [Math.sin(heading) * way, Math.cos(heading) * way]
    for (let i = 0; i < 1500; i++) {
      const [along, aside] = [6 + 150 * luck(), 240 * (luck() - 0.5)]
      const [x, z] = [x0 + sin * along + cos * aside, z0 - cos * along + sin * aside]
      const { s, u } = ground.near(x, z)
      if (Math.abs(u) < 11 || kept.some(({ at }) => (at[0] - x) ** 2 + (at[2] - z) ** 2 < gap * gap)) continue
      kept.push({ s, u, at: [x, ground.height(x, z), z], steep: 0, luck })
    }
  }
  return kept
}

/** The copies of a tree lean a little, each its own way. */
function rooted(spot: Spot, size: number): Copy {
  const copy = stand(spot, spot.luck() * 6.28, size, 0.1)
  const lean = 0.035 * copy.y[1]
  return { ...copy, y: [lean * (spot.luck() - 0.5), copy.y[1], lean * (spot.luck() - 0.5)] }
}

interface Tree {
  readonly kind: number
  readonly copy: Copy
}
/** Giants and their crowns share the places. `dark` says which crowns throw shade. */
function forestOf(
  label: string,
  trees: readonly Tree[],
  detail: (kind: number) => readonly [trunk: Detail, crown: Detail],
  reach: Reach,
  dark: ((crown: Conifer, copy: Copy) => boolean) | null
): readonly Crowd[] {
  return giants.flatMap((_, kind) => {
    const copies = trees.filter(tree => tree.kind === kind).map(({ copy }) => copy)
    const black = copies.map(copy => dark?.(giants[kind]!.crown, copy) ?? false)
    const [trunk, crown] = detail(kind)
    const crowns = (shades: boolean): Crowd => ({
      label: `${label} crown ${kind}${shades ? " dark" : ""}`,
      detail: crown,
      copies: copies.filter((_, i) => black[i] === shades),
      reach,
      skin: greenSkin,
      leafy: true,
      shades
    })
    return [
      { label: `${label} trunk ${kind}`, detail: trunk, copies, reach, skin: trunkSkin, shades: !!dark },
      crowns(true),
      crowns(false)
    ].filter(({ copies }) => copies.length)
  })
}

/**
 * Whether a crown may throw shade. In a wood this deep the crowns would keep almost every ray from the road, so where
 * the sun is to break through, the crowns in its way let it pass and leave the shade to the trunks.
 */
function shadeOf({ course: { road, evening }, ground }: Site) {
  const [x, y, z] = evening.sun
  const flat = Math.hypot(x, z)
  const lit = (s: number) => noise(s * 0.034 + 5.3, 0.5) > -0.22
  return ({ base, tall }: Conifer, { at, y: up }: Copy) => {
    for (let out = 0; out < 200; out += 5) {
      const [px, pz] = [at[0] - (x / flat) * out, at[2] - (z / flat) * out]
      const { s, u } = ground.near(px, pz)
      if (Math.abs(u) > 11) continue
      const high = (road.at(s).y + (out * y) / flat - at[1]) / up[1]
      if (high > base - 2 && high < tall && lit(s)) return false
    }
    return true
  }
}

/** Needles that drift over both edges of the asphalt, in strips that lie a finger above it. */
function strewn({ course: { road } }: Site): Crowd {
  const [long, inner, outer] = [3, 2.2, 4.25]
  const mesh = builder()
  const lift = (u: number) => (u < halfWidth ? crown(u) : 0) + 0.008
  const rows = [0, 1].map(end =>
    [0, 0.4, 0.73, 1].map((t): Vec => {
      const u = mix(inner, outer, t)
      return [u - outer, lift(u), (0.5 - end) * long]
    })
  )
  mesh.sheet(rows, { color: [1, 1, 1] }, { flip: true, normal: () => [0, 1, 0] })
  const copies = Array.from({ length: Math.floor(road.length / long) * 2 - 2 }, (_, i): Copy => {
    const p = road.at((Math.floor(i / 2) + 0.5) * long)
    const [c, s] = [Math.cos(p.heading), Math.sin(p.heading)]
    // Turned half around, the strip of the right edge fits the left one.
    const side = i % 2 ? 1 : -1
    return {
      at: [p.x + c * side * outer, p.y, p.z + s * side * outer],
      x: [c * side, 0, s * side],
      y: [0, 1, 0],
      z: [-s * side, p.grade * side, c * side]
    }
  })
  const detail = [{ mesh: mesh.build(), until: 90 }]
  return { label: "strewn", detail, copies, reach: { radius: 5 }, skin: strewnSkin, shades: false }
}

/** Old trees as close to the road as they may stand and rank behind rank, young ones, ferns and fallen trunks. */
export function plants(site: Site): readonly Crowd[] {
  const { course, ground } = site
  const { clear } = site.verge
  const beside = ({ u }: { readonly u: number }) => Math.abs(u) - halfWidth

  const tree = (spot: Spot, thickest: number): Tree => {
    // The foot of a trunk is half as wide again as the trunk, and nobody plants a tree on the asphalt.
    const room = giants.filter(({ trunk: { thick } }) => thick < thickest && thick * 1.45 + 2.1 < beside(spot)).length
    return { kind: Math.min(room - 1, Math.floor(spot.luck() * room)), copy: rooted(spot, 0.92 + 0.16 * spot.luck()) }
  }
  const front = scatter(site, 71, 900, [3.3, 13], 6.4, spot =>
    clear(spot.s, spot.u, 2.4) && beside(spot) > 2.1 + opening(course, spot) - halfWidth
  ).map(spot => tree(spot, 9))
  const ranks = scatter(site, 72, 2600, [12.5, 44], 7, ({ at }) =>
    !front.some(({ copy }) => (copy.at[0] - at[0]) ** 2 + (copy.at[2] - at[2]) ** 2 < 40)
  ).map(spot => tree(spot, 9))
  const last = beyond(site, 74, 7).map(spot => tree(spot, 9))
  const back = scatter(site, 73, 3600, [44, 118], 8.5, () => true).map(spot => tree(spot, 1))

  const dark = shadeOf(site)
  const known = giants.map(({ trunk, crown }) =>
    [trunkDetail(trunk, [30, 95, 1200]), conifer(crown, [48, 130, 1200])] as const
  )
  const plain = known.map(([trunk, crown]) => [trunk.slice(-1), crown.slice(-1)] as const)

  const saplings = scatter(site, 81, 2600, [2.4, 42], 2.2, spot => {
    const { s, u, at, luck } = spot
    const grove = noise(at[0] * 0.06, at[2] * 0.06 + 30)
    return clear(s, u, 1.7) && Math.abs(u) > opening(course, spot) + 1.5 && grove > 0.5 * luck() - 0.25
  })
  /** How far beside the road each kind of young tree keeps its boughs off it. */
  const room = [2.4, 3.6, 4.6, 7]
  const growing = young.flatMap((kind, i) => {
    const spots = saplings.filter((spot, k) => k % young.length === i && beside(spot) > room[i]!)
    const copies = spots.map(spot => stand(spot, spot.luck() * 6.28, 0.75 + 0.5 * spot.luck(), 0.05))
    const detail = conifer(kind, [20 + 7 * i, 65 + 15 * i, 300])
    return [true, false].map((shades): Crowd => ({
      label: `young ${i}${shades ? " dark" : ""}`,
      detail,
      copies: copies.filter(copy => dark(kind, copy) === shades),
      reach: { radius: kind.tall * 1.3 },
      shades
    }))
  })

  // Young wood stands thick where nobody walks, and closes the view between the trunks.
  const thicket = crowds(
    "thicket",
    young.slice(1).map((kind, i) => conifer(kind, [0, 40 + 10 * i, 420]).slice(1)),
    scatter(site, 83, 5200, [24, 118], 5, () => true),
    { reach: { radius: 28, bin: 48 } },
    spot => stand(spot, spot.luck() * 6.28, 0.9 + 0.8 * spot.luck(), 0.1)
  ).map((crowd): Crowd => ({ ...crowd, shades: false }))

  const ferns = crowds(
    "fern",
    [0.95, 0.75, 0.6].map((size, i) => fern(i + 1, size, [14, 40, 110])),
    scatter(site, 91, 15000, [0.9, 26], 0.62, ({ s, u, at: [x, , z], luck }) => {
      const patch = noise(x * 0.13 + 9, z * 0.13) + 0.25 * noise(x * 0.5, z * 0.5)
      return clear(s, u, 0.8) && patch > 0.5 * luck() - 0.16
    }),
    { reach: { radius: 1.6, bin: 16 } },
    spot => stand(spot, spot.luck() * 6.28, 0.7 + 0.6 * spot.luck(), 0.04)
  )

  /** A trunk that fell years ago lies on the ground from its root to where it broke. */
  const lying = (long: number, thick: number) => (spot: Spot): Copy => {
    const heading = course.road.at(spot.s).heading + mix(-0.5, 0.5, spot.luck()) + (spot.luck() < 0.5 ? Math.PI : 0)
    const way = [Math.sin(heading), -Math.cos(heading)] as const
    const [x0, z0] = [spot.at[0] - way[0] * long * 0.5, spot.at[2] - way[1] * long * 0.5]
    const [x1, z1] = [x0 + way[0] * long, z0 + way[1] * long]
    const low = ground.height(x0, z0) + thick * 0.62
    const y = unit([x1 - x0, ground.height(x1, z1) + thick * 0.4 - low, z1 - z0])
    const x = unit([-way[1], 0, way[0]])
    const z: Vec = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
    return { at: [x0, low, z0], x, y, z }
  }
  /** Somebody has sawn up whatever fell towards the road. A trunk is widest at its root. */
  const cleared = (long: number, thick: number) => ({ at, y }: Copy) =>
    [0, 0.5, 1].every(share => {
      const { u } = ground.near(at[0] + y[0] * long * share, at[2] + y[2] * long * share)
      return Math.abs(u) > halfWidth + 0.6 + thick * (2 - share)
    })
  const fallen = scatter(site, 95, 260, [3.4, 30], 13, spot =>
    clear(spot.s, spot.u, 7) && beside(spot) > opening(course, spot)
  )
  const logs = [
    { seed: 61, thick: 0.52, tall: 30, end: 11 },
    { seed: 62, thick: 0.78, tall: 36, end: 14 }
  ].map((log, i): Crowd => ({
    label: `log ${i}`,
    detail: trunkDetail(log, [30, 80, 300]),
    copies: fallen.filter((_, k) => k % 2 === i).map(lying(log.end, log.thick)).filter(cleared(log.end, log.thick)),
    reach: { radius: 15 },
    skin: trunkSkin
  }))

  return [
    strewn(site),
    ...forestOf("tree", [...front, ...ranks, ...last], kind => known[kind]!, { radius: 60, bin: 40 }, dark),
    ...forestOf("back", back, kind => plain[kind]!, { radius: 60, bin: 96 }, null),
    ...logs,
    ...[...growing, ...thicket, ...ferns].map((crowd): Crowd => ({ ...crowd, skin: greenSkin, leafy: true }))
  ]
}
