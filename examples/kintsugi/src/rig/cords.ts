import type { Cord } from "../render/shot.ts"
import { add, clamp, mix, mix3, place, type Frame, type V3 } from "./math.ts"
import { partIndex } from "./parts.ts"
import { bed } from "./skeleton.ts"

interface Strand {
  /** The piece it is tied to and where, or the strand whose end it hangs from. */
  readonly on: string | number
  readonly at: V3
  readonly links: number
  /** Of the whole strand. */
  readonly length: number
  readonly radius: number
  /** The first link is this much thicker: a knot. */
  readonly knot?: number
  /** Where on the same piece its third point likes to lie, for hair that is combed. */
  readonly lie?: V3
}
/** A bundle of short threads under the end of another strand. */
const tassel = (on: number, length: number, threads: number, radius: number, links = 2): Strand[] =>
  Array.from({ length: threads }, (_, i): Strand => {
    const around = 2 * Math.PI * i / threads
    return { on, at: [0.012 * Math.cos(around), 0, 0.012 * Math.sin(around)], links, length, radius }
  })

const sagi: readonly Strand[] = [
  { on: "pelvis", at: [0.03, 0.03, -0.122], links: 19, length: 0.86, radius: 0.0068, knot: 1.45 },
  { on: "pelvis", at: [-0.03, 0.03, -0.122], links: 17, length: 0.72, radius: 0.0068, knot: 1.45 },
  { on: "head", at: [0.018, 0.09, -0.1], links: 9, length: 0.42, radius: 0.0042 },
  { on: "head", at: [-0.018, 0.09, -0.1], links: 8, length: 0.35, radius: 0.0042 },
  ...tassel(0, 0.1, 5, 0.0052), ...tassel(1, 0.1, 5, 0.0052),
  ...tassel(2, 0.05, 2, 0.0042), ...tassel(3, 0.05, 2, 0.0042)
]
/** Combed back from the dome of the helmet and over the neck plates, like the mane of a dancing lion. */
const mane = Array.from({ length: 9 }, (_, i): Strand => {
  const across = (i - 4) / 4
  const around = across * 1.25
  return {
    on: "crest", links: 6, length: 0.6 - 0.16 * Math.abs(across) - 0.04 * (i % 2), radius: 0.01,
    at: [0.092 * Math.sin(around), 0.24 - 0.03 * across * across, -0.018 - 0.102 * Math.cos(around)],
    lie: [0.2 * Math.sin(around), 0.06, -0.018 - 0.21 * Math.cos(around)]
  }
})
const [plateL, plateR, beltL, beltR] = [mane.length, mane.length + 1, mane.length + 2, mane.length + 3] as const
const tetsu: readonly Strand[] = [
  ...mane,
  { on: "shoulderL", at: [0.1, -0.1, -0.13], links: 4, length: 0.17, radius: 0.0072, knot: 1.35 },
  { on: "shoulderR", at: [0.1, -0.1, -0.13], links: 4, length: 0.17, radius: 0.0072, knot: 1.35 },
  { on: "pelvis", at: [0.05, 0.02, -0.19], links: 7, length: 0.36, radius: 0.0088, knot: 1.13 },
  { on: "pelvis", at: [-0.05, 0.02, -0.19], links: 6, length: 0.3, radius: 0.0088, knot: 1.13 },
  ...tassel(plateL, 0.06, 3, 0.0055, 1), ...tassel(plateR, 0.06, 3, 0.0055, 1),
  ...tassel(beltL, 0.07, 3, 0.006, 1), ...tassel(beltR, 0.07, 3, 0.006, 1)
]
const sets = [sagi, tetsu] as const

interface Solid {
  readonly a: V3
  readonly b: V3
  readonly radius: number
}
/** Capsules between the joints that silk lies on. */
const limbs = [
  ["pelvis", "chest", 0.1, 0.18], ["chest", "neck", 0.095, 0.18], ["neck", "head", 0.055, 0.11],
  ["upperArmL", "upperArmR", 0.065, 0.12], ["thighL", "shinL", 0.068, 0.1], ["thighR", "shinR", 0.068, 0.1],
  ["shinL", "footL", 0.05, 0.075], ["shinR", "footR", 0.05, 0.075],
  ["upperArmL", "forearmL", 0.05, 0.075], ["upperArmR", "forearmR", 0.05, 0.075]
] as const
/** The back of the head. TETSU wears a dome with a wide neck guard under it. */
const hoods: readonly [readonly (Solid & { readonly on: string })[], readonly (Solid & { readonly on: string })[]] = [
  [{ on: "head", a: [0, 0.07, 0], b: [0, 0.13, 0], radius: 0.085 }],
  [
    { on: "crest", a: [0, 0.15, -0.016], b: [0, 0.14, -0.022], radius: 0.126 },
    { on: "crest", a: [-0.045, 0.05, -0.052], b: [0.045, 0.05, -0.052], radius: 0.15 }
  ]
]
const solids = (look: 0 | 1, frames: readonly Frame[]): Solid[] => [
  ...limbs.map(([from, to, slim, broad]): Solid => ({
    a: frames[partIndex[from]!]!.at, b: frames[partIndex[to]!]!.at, radius: look === 0 ? slim : broad
  })),
  ...hoods[look].map(({ on, a, b, radius }): Solid => {
    const frame = frames[partIndex[on]!]!
    return { a: place(frame, a), b: place(frame, b), radius }
  })
]

const step = 1 / 120
const passes = 4
const fastest = 16
/** Silk is light: it falls slowly, follows the air and floats. */
const gravity = 8.2
const air = 2.2
/** How much of the way to its place combed hair goes back in one step. */
const comb = 0.055

/** Chains of points that keep their distance. They are pinned to the body and thrown around by it. */
export function createCords(look: 0 | 1) {
  const strands = sets[look]
  /** Index of the first point of each strand. */
  const first: number[] = []
  let count = 0
  for (const { links } of strands) {
    first.push(count)
    count += links + 1
  }
  const now = new Float64Array(count * 3)
  const speed = new Float64Array(count * 3)
  const old = new Float64Array(count * 3)
  const solid = new Float64Array((limbs.length + hoods[look].length) * 7)
  let pins: V3[] | undefined
  let bodies: Solid[] = []

  const spot = (frames: readonly Frame[], on: string | number, at: V3) =>
    typeof on === "string" ? place(frames[partIndex[on]!]!, at) : at
  /** Where every strand begins, and then where every strand likes to lie. */
  const pinsOf = (frames: readonly Frame[]) => [
    ...strands.map(({ on, at }) => spot(frames, on, at)),
    ...strands.map(({ on, at, lie }) => spot(frames, on, lie ?? at))
  ]
  /** Where a strand begins: on the body, or under the end of the strand it hangs from. */
  const pin = (i: number, from: readonly V3[], to: readonly V3[], u: number): V3 => {
    const { on, at } = strands[i]!
    if (typeof on === "string") return mix3(from[i]!, to[i]!, u)
    const end = (first[on]! + strands[on]!.links) * 3
    return [now[end]! + at[0], now[end + 1]! + at[1], now[end + 2]! + at[2]]
  }

  function hang(to: readonly V3[]) {
    strands.forEach(({ links, length }, i) => {
      const from = pin(i, to, to, 1)
      for (let k = 0; k <= links; k++) {
        const o = (first[i]! + k) * 3
        now[o] = from[0]
        now[o + 1] = Math.max(0.01, from[1] - length * k / links)
        now[o + 2] = from[2]
      }
    })
    speed.fill(0)
  }

  /** One small step, at the share `u` of the way from the pins and solids of the last frame to those of this one. */
  function advance(
    from: readonly V3[], to: readonly V3[], before: readonly Solid[], after: readonly Solid[],
    u: number, h: number, wind: V3
  ) {
    old.set(now)
    const thick = Math.exp(-7 * h)
    const thin = Math.exp(-air * h)
    for (let o = 0; o < now.length; o += 3) {
      const wet = now[o + 1]! < 0
      const keep = wet ? thick : thin
      for (let a = 0; a < 3; a++) speed[o + a] = wind[a]! * (wet ? 0 : 1 - keep) + speed[o + a]! * keep
      speed[o + 1] = speed[o + 1]! + (wet ? 9 : -gravity) * h
      for (let a = 0; a < 3; a++) now[o + a] = now[o + a]! + speed[o + a]! * h
    }
    set(before, after, u)
    strands.forEach((strand, i) => {
      const { links, length, radius, lie } = strand
      const link = length / links
      const head = first[i]! * 3
      const start = pin(i, from, to, u)
      const near = around(start[0], start[1], start[2], length)
      if (lie) {
        const n = strands.length + i
        for (let a = 0; a < 3; a++) now[head + 6 + a] = mix(now[head + 6 + a]!, mix(from[n]![a]!, to[n]![a]!, u), comb)
      }
      for (let pass = 0; pass < passes; pass++) {
        for (let a = 0; a < 3; a++) now[head + a] = start[a]!
        for (let k = 1; k <= links; k++) {
          const o = head + k * 3
          if (pass % 2 === 0) for (const c of near) push(o, c, radius)
          pull(o - 3, o, link, k === 1 ? 0 : 0.5, false)
          if (now[o + 1]! < bed + radius) now[o + 1] = bed + radius
        }
      }
      // Whatever the passes left stretched is taken in from the knot down, so a strand never looks like rubber.
      for (let k = 1; k <= links; k++) pull(head + k * 3 - 3, head + k * 3, link * 1.03, 0, true)
    })
    for (let o = 0; o < now.length; o += 3) {
      const x = (now[o]! - old[o]!) / h
      const y = (now[o + 1]! - old[o + 1]!) / h
      const z = (now[o + 2]! - old[o + 2]!) / h
      const slow = Math.min(1, fastest / (Math.sqrt(x * x + y * y + z * z) + 1e-9))
      speed[o] = x * slow
      speed[o + 1] = y * slow
      speed[o + 2] = z * slow
    }
  }
  /** Bring two points to their distance. `share` is the part of the way the upper one moves. */
  function pull(p: number, q: number, link: number, share: number, onlyIn: boolean) {
    const dx = now[q]! - now[p]!
    const dy = now[q + 1]! - now[p + 1]!
    const dz = now[q + 2]! - now[p + 2]!
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (d < 1e-6 || onlyIn && d <= link) return
    const up = (d - link) / d * share
    const down = (d - link) / d * (1 - share)
    now[p] = now[p]! + dx * up
    now[p + 1] = now[p + 1]! + dy * up
    now[p + 2] = now[p + 2]! + dz * up
    now[q] = now[q]! - dx * down
    now[q + 1] = now[q + 1]! - dy * down
    now[q + 2] = now[q + 2]! - dz * down
  }
  /** Out of the capsule that begins at `solid[c]`, along the shortest way. */
  function push(o: number, c: number, thickness: number) {
    const px = now[o]! - solid[c]!
    const py = now[o + 1]! - solid[c + 1]!
    const pz = now[o + 2]! - solid[c + 2]!
    const lx = solid[c + 3]!
    const ly = solid[c + 4]!
    const lz = solid[c + 5]!
    const t = Math.min(1, Math.max(0, (px * lx + py * ly + pz * lz) / (lx * lx + ly * ly + lz * lz + 1e-9)))
    const x = px - lx * t
    const y = py - ly * t
    const z = pz - lz * t
    const room = solid[c + 6]! + thickness
    const square = x * x + y * y + z * z
    if (square >= room * room || square < 1e-12) return
    const by = room / Math.sqrt(square) - 1
    now[o] = now[o]! + x * by
    now[o + 1] = now[o + 1]! + y * by
    now[o + 2] = now[o + 2]! + z * by
    // Silk drags on the glaze it slides over.
    for (let i = 0; i < 3; i++) old[o + i] = old[o + i]! + (now[o + i]! - old[o + i]!) * 0.12
  }
  /** The capsules a strand can touch at all. */
  function around(x: number, y: number, z: number, length: number): number[] {
    const out: number[] = []
    for (let c = 0; c < solid.length; c += 7) {
      const [px, py, pz] = [x - solid[c]!, y - solid[c + 1]!, z - solid[c + 2]!]
      const [lx, ly, lz] = [solid[c + 3]!, solid[c + 4]!, solid[c + 5]!]
      const t = clamp((px * lx + py * ly + pz * lz) / (lx * lx + ly * ly + lz * lz + 1e-9))
      if (Math.hypot(px - lx * t, py - ly * t, pz - lz * t) < solid[c + 6]! + length + 0.02) out.push(c)
    }
    return out
  }
  /** The capsules between two frames, as a start, a line and a radius. */
  function set(before: readonly Solid[], after: readonly Solid[], u: number) {
    after.forEach(({ a, b, radius }, i) => {
      const was = before[i]!
      for (let k = 0; k < 3; k++) {
        const from = mix(was.a[k]!, a[k]!, u)
        solid[i * 7 + k] = from
        solid[i * 7 + 3 + k] = mix(was.b[k]!, b[k]!, u) - from
      }
      solid[i * 7 + 6] = radius
    })
  }

  return {
    reset() {
      pins = undefined
    },
    /** Move everything with a body that has been put somewhere else. */
    carry(by: V3) {
      if (!pins) return
      for (let o = 0; o < now.length; o++) now[o] = now[o]! + by[o % 3]!
      pins = pins.map((p, i) => typeof strands[i % strands.length]!.on === "string" ? add(p, by) : p)
      bodies = bodies.map(({ a, b, radius }) => ({ a: add(a, by), b: add(b, by), radius }))
    },
    update(frames: readonly Frame[], seconds: number, wind: V3) {
      const to = pinsOf(frames)
      const after = solids(look, frames)
      if (!pins) {
        hang(to)
        for (let i = 0; i < 90; i++) advance(to, to, after, after, 1, 1 / 90, wind)
      } else if (seconds > 1e-5) {
        const steps = Math.ceil(seconds / step - 1e-6)
        for (let i = 1; i <= steps; i++) advance(pins, to, bodies, after, i / steps, seconds / steps, wind)
      }
      pins = to
      bodies = after
    },
    draw(): Cord[] {
      return strands.flatMap(({ links, radius, knot = 1 }, i) => Array.from({ length: links }, (_, k): Cord => {
        const o = (first[i]! + k) * 3
        const thick = clamp(k === 0 ? radius * knot : radius, 0.004, 0.01)
        return { a: [now[o]!, now[o + 1]!, now[o + 2]!], b: [now[o + 3]!, now[o + 4]!, now[o + 5]!], radius: thick }
      }))
    }
  }
}
