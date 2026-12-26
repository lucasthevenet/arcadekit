import { behind, cut, edge } from "../../../road/canyon.ts"
import type { Course } from "../../../road/courses.ts"
import type { Ground } from "../../../road/ground.ts"
import { crests, wave, waves } from "../../../road/relief.ts"
import { clamp, mix, smooth } from "../../../road/road.ts"
import { random } from "../../noise.ts"
import { weave, type Shape } from "../../terrain.ts"

/** The beds lie aslant: how many metres one falls for every metre east and south. */
export const dip = [-0.1, 0.3] as const
/** Cracks part all beds about every so many metres of road, and lean so many metres for one of height. */
const panel = 15
const slant = 0.24
/** The step of a joint takes this much of the road, so that both sides of it can be seen. */
const joint = 0.035

type Side = -1 | 1

/** Rock of one age. Heights count along the beds, not above the sea. */
interface Bed {
  readonly low: number
  readonly high: number
  /** 0 thin, soft layers, 1 beds of a metre or two, 2 massive ones. */
  readonly kind: 0 | 1 | 2
  /** How far its face stands out in front of the others. */
  readonly stands: number
  /** Metres between the joints that part it into blocks, and how far they lean. */
  readonly blocks: number
  readonly lean: number
}

/** All beds the road cuts through, the oldest first: massive ones, and packs of thin ones that rot away between them. */
function sediment() {
  const r = random(7717)
  const beds: Bed[] = []
  let low = -330
  const settle = (thick: number, kind: Bed["kind"], stands: number, blocks: number) => {
    beds.push({ low, high: low + thick, kind, stands, blocks, lean: (r() - 0.5) * 1.1 })
    low += thick
  }
  while (low < 310) {
    settle(2.3 + 3.4 * r() ** 1.4, 2, 0.3 + 0.55 * r(), 4 + 5 * r())
    const thin = r() < 0.75 ? 2 + Math.floor(4 * r()) : 0
    for (let i = 0; i < thin; i++) settle(0.2 + 0.4 * r(), 0, -0.75 + 0.7 * r(), 0.9 + 1.4 * r())
    if (r() < 0.55) settle(0.8 + 1.1 * r(), 1, -0.1 + 0.5 * r(), 1.6 + 2.4 * r())
    if (r() < 0.4) settle(0.25 + 0.35 * r(), 0, -0.7 + 0.5 * r(), 0.8 + r())
  }
  return beds
}

/** Luck that a place in the rock keeps, 0 to 1. `trait` tells the uses of it apart. */
function chance(a: number, b: number, trait: number) {
  let h = Math.imul(a, 0x1b873593) ^ Math.imul(b, 0x27d4eb2f) ^ Math.imul(trait, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** The lines of a row that is not quite even, one about every metre. */
const line = (i: number, row: number) => i + 0.8 * (chance(i, row, 0) - 0.5)
/** The number of the last such line before x. */
function before(x: number, row: number) {
  const i = Math.floor(x)
  if (x < line(i, row)) return i - 1
  return x < line(i + 1, row) ? i : i + 1
}

/** Faces that slabs have burst off, two or three metres wide, each flat and turned its own way. */
function scars(x: number, y: number, row: number) {
  const size = 2.5
  const [i, j] = [Math.floor(x / size), Math.floor(y / size)]
  let best = Infinity
  let depth = 0
  for (let b = j - 1; b <= j + 1; b++) {
    for (let a = i - 1; a <= i + 1; a++) {
      const dx = x - (a + chance(a, b, row)) * size
      const dy = y - (b + chance(b, a, row + 1)) * size
      const away = dx * dx + dy * dy
      if (away > best) continue
      best = away
      const [turn, tip] = [chance(a, b, row + 3) - 0.5, chance(a, b, row + 4) - 0.5]
      depth = (chance(a, b, row + 2) - 0.5) * 0.5 + dx * turn * 0.5 + dy * tip * 0.7
    }
  }
  return depth
}

/** Where a bed shows at one metre of the road: its own heights above the road, and what sand and air leave of them. */
interface Slice {
  readonly low: number
  readonly high: number
  readonly bottom: number
  readonly top: number
}

/**
 * The walls of the road, bed upon bed. Massive beds stand out and throw shade on the soft ones below, cracks part them
 * into blocks, and some blocks have gone. Every bed is a sheet of its own: its face, the ledge on top of it and its
 * underside, both of which run far enough into the rock to meet the next bed.
 */
export function walls({ road, evening: { sun } }: Course, ground: Ground): Shape {
  const { point, triangle, cut: block, build } = weave()
  const beds = sediment()
  const { length } = road

  function raise(side: Side) {
    const own = side < 0 ? 40 : 0
    const cracks = 9000 + side
    /** What lies at the height of the road, counted along the beds, and how much of that a metre up the face is worth. */
    const levels = Array.from({ length: Math.ceil(length) + 2 }, (_, s) => {
      const { foot, lean } = cut(s, side)
      const { x, y, z, heading } = road.at(s)
      const [c, n] = [Math.cos(heading) * side, Math.sin(heading) * side]
      const u = edge + foot
      const sag = 1.5 * wave(s * 0.021 + own, 9.3) + 0.4 * wave(s * 0.11 + own, 2.1)
      return [y + dip[0] * (x + c * u) + dip[1] * (z + n * u) + sag, 1 + lean * (dip[0] * c + dip[1] * n)] as const
    })
    function level(s: number) {
      const i = Math.floor(s)
      const [a, b] = [levels[i]!, levels[i + 1]!]
      return [mix(a[0], b[0], s - i), mix(a[1], b[1], s - i)] as const
    }
    const crest = (s: number) => {
      const { top } = cut(s, side)
      return top < 1 ? 0 : top + 0.9 * waves(s * 0.29, 3.3 + side, 3)
    }

    /** How far the rock stands out towards the road. `at` is the metre where the joints are counted. */
    function stands(index: number, at: number, s: number, middle: number, y: number, t: number) {
      const bed = beds[index]!
      const place = (at + slant * middle) / panel
      const k = before(place, cracks)
      const [across, rest] = [(place - line(k, cracks)) * panel, (line(k + 1, cracks) - place) * panel]
      const slab = (chance(k, cracks, 1) - 0.5) * 1.7 + (chance(k, cracks, 2) - 0.5) * 0.22 * (across - panel / 2)
      const crack = 1.1 * smooth(0.6, 0, Math.min(across, rest)) * chance(k, cracks, 3)
      const layer = bed.stands * (0.75 + 0.7 * wave(s * 0.055 + own, index * 5.3))
      const broken = smooth(-0.35, 0.35, wave(s * 0.05 + own, index * 1.7 + 4)) * (bed.kind === 2 ? 0.7 : 1)
      const j = before(at / bed.blocks, index)
      const here = at - (line(j, index) + 0.5) * bed.blocks
      const lost = chance(j, index, 1) > 0.88 ? -0.7 : 0
      const piece = (chance(j, index, 2) - 0.5) * (bed.kind === 0 ? 0.6 : 0.8) + lost
      const turned = (chance(j, index, 3) - 0.5) * 0.45 * here + (chance(j, index, 4) - 0.5) * 0.7 * (t - 0.5)
      const bulge = bed.kind === 2 ? 0.35 * (4 * t * (1 - t) - 0.7) : 0
      const worn = (crests(s * 0.13 + own, y * 0.17 + index * 2.3, 3) - 0.55) * 1.1 + waves(s * 0.5, y * 0.6 + own, 2) * 0.35
      const burst = bed.kind === 2 ? scars(s + own * 9, y * 1.2, 50 + (index % 7) * 5) : 0
      return clamp(layer + slab - crack + broken * (piece + turned) + worn + bulge + burst, 0.3 - behind, 1.7)
    }

    function slice(index: number, s: number): Slice {
      const { low, high } = beds[index]!
      const [from, worth] = level(s)
      const [a, b] = [(low - from) / worth, (high - from) / worth]
      const rim = crest(s)
      return { low: a, high: b, bottom: clamp(a, -0.9, rim), top: clamp(b, -0.9, rim) }
    }

    /** Where to cut a bed: evenly, and on both sides of every crack, so that blocks have edges. A step is a pair. */
    function places(index: number, from: number, to: number) {
      const { blocks } = beds[index]!
      const steps: number[] = []
      for (let j = Math.floor(from / blocks) - 1; j <= to / blocks + 1; j++) steps.push(line(j, index) * blocks)
      for (let k = Math.floor(from / panel) - 1; k <= to / panel + 2; k++) {
        let at = line(k, cracks) * panel
        const goal = at
        for (let i = 0; i < 4; i++) {
          const { low, high } = slice(index, clamp(at, 1, length - 1))
          at = goal - slant * clamp((low + high) / 2, -2, 30)
        }
        steps.push(at)
      }
      const inside = steps.filter(s => s > from + 0.2 && s < to - 0.2).sort((a, b) => a - b)
      const found: { readonly s: number; readonly step: boolean }[] = []
      let last = from
      for (const s of [...inside, to]) {
        const span = s - last - 2 * joint
        if (span <= 0.05) continue
        const count = Math.max(1, Math.round(span / 0.7))
        const first = last === from ? last : last + joint
        for (let n = 0; n < count; n++) found.push({ s: first + (span * n) / count, step: n === 0 && last !== from })
        found.push({ s: s - joint, step: false })
        last = s
      }
      return found
    }

    function lay(index: number, from: number, to: number) {
      const { low, high, kind } = beds[index]!
      const many = high - low > 3.8 ? [0.14, 0.29, 0.43, 0.57, 0.71, 0.86] : [0.2, 0.4, 0.6, 0.8]
      const inner = kind === 0 ? [] : kind === 1 ? [0.5] : many
      let along = from
      let was: { readonly s: number; readonly face: number; readonly ids: () => readonly number[]; readonly flat: boolean } | undefined
      let count = 0
      const join = (a: readonly number[], b: readonly number[]) => {
        for (let r = 0; r < a.length - 1; r++) {
          const [p, q, m, n] = [a[r]!, b[r]!, a[r + 1]!, b[r + 1]!]
          if (side > 0) {
            triangle(p, m, q)
            triangle(q, m, n)
          } else {
            triangle(p, q, m)
            triangle(q, n, m)
          }
        }
      }
      for (const { s, step } of places(index, from, to)) {
        if (count++ % 50 === 0) block()
        const { low, high, bottom, top } = slice(index, s)
        const middle = clamp((low + high) / 2, -2, 30)
        const face = stands(index, s, s, middle, middle, 0.5)
        if (was) along += Math.max(s - was.s, Math.abs(face - was.face))
        const [far, flat] = [along, top - bottom < 0.002]
        const make = () => column(index, s, far, middle, face, inner)
        let made: readonly number[] | undefined
        const ids = () => (made ??= make())
        if (was && !(flat && was.flat)) {
          // The side of a step has corners of its own, so that light breaks at its edges.
          if (step && Math.abs(face - was.face) > 0.08) join(column(index, was.s, far, middle, was.face, inner), make())
          else join(was.ids(), ids())
        }
        was = { s, face, ids, flat }
      }
    }

    /** The points of a bed at one metre of the road, from deep under it over its face to the back of its ledge. */
    function column(index: number, s: number, along: number, middle: number, face: number, inner: readonly number[]) {
      const bed = beds[index]!
      // Joints lean, so the points of a column lie at different metres of the road.
      const reach = bed.lean * (bed.high - bed.low) * 0.5
      const [under, over] = [clamp(s - reach, 1, length - 1), clamp(s + reach, 1, length - 1)]
      const [floor, roof] = [slice(index, under), slice(index, over)]
      const size = Math.max(0, roof.top - floor.bottom)
      const own = cut(s, side)
      const other = cut(s, side < 0 ? 1 : -1)
      const j = before(s / bed.blocks, index)
      const tone = 0.52 + 0.46 * chance(j, index, 5)

      // What stands out above hides the sky, and what stands out below hides the light of the sand.
      const above = roof.high < own.top && index < beds.length - 1 ? stands(index + 1, s, s, roof.high, roof.high, 0.1) - face : -1
      const below = index > 0 ? stands(index - 1, s, s, floor.low, floor.low, 0.9) - face : -1

      const put = (t: number, back: number | null, share: number, pull = 0, lift = 0) => {
        const [at, y] = [mix(under, over, t), Math.max(floor.bottom, mix(floor.bottom, roof.top, t)) + lift]
        const { x, y: road0, z, heading } = road.at(at)
        const [c, n] = [Math.cos(heading) * side, Math.sin(heading) * side]
        const through = clamp(mix((y - floor.low) / (floor.high - floor.low), (y - roof.low) / (roof.high - roof.low), t), 0.01, 0.99)
        const mean = own.foot + own.lean * Math.max(0, y)
        const out = back ?? stands(index, s, at, middle, y, through) - pull
        const u = edge + mean - out

        const facing = Math.max(0, sun[0] * c + sun[2] * n)
        const wide = 2 * edge + own.foot + other.foot + own.lean * Math.max(0, y) + other.lean * other.top * 0.5
        const rises = (height: number) => (height - y) / Math.hypot(height - y, wide)
        // The wall across shines back what the sun gives it above the shade of this one.
        const lit = own.top - (wide * sun[1]) / Math.max(0.05, facing)
        const shine = facing * Math.max(0, rises(other.top) - rises(clamp(lit, 0, other.top)))
        const sand = facing * 0.5 * smooth(2, -6, lit) * smooth(14, 0, y)
        const hidden = above > 0 ? 0.88 * (above / (above + Math.max(0, roof.high - y) + 0.12)) : 0
        const propped = below > 0 ? 0.6 * (below / (below + Math.max(0, y - floor.low) + 0.12)) : 0
        const open = share * (1 - 0.6 * Math.max(0, rises(other.top))) * (1 - hidden) * (1 - propped)
        const id = index * 3 + bed.kind + through
        return point(x + c * u, road0 + y, z + n * u, id, side * (1000 + along), shine + sand, tone, 1, open)
      }
      /** Where the bed ends at the rim of the wall, it runs back until the land closes over it. */
      function close() {
        const { x, y, z, heading } = road.at(over)
        const [c, n] = [Math.cos(heading) * side, Math.sin(heading) * side]
        const far = edge + own.foot + own.lean * roof.top + 3.4
        const land = ground.height(x + c * far, z + n * far) - y
        const high = y + Math.min(roof.top + 0.5, land) - 0.35
        return point(x + c * far, high, z + n * far, index * 3 + bed.kind + 0.98, side * (1000 + along + 4), 0, tone, 1, 1)
      }
      const chips = (row: number) => Math.max(0, waves(s * 0.85 + index * 7.1, index * 2.3 + row, 3))
      const worn = bed.kind === 2 ? 1.5 : 1
      const [low, high] = [
        Math.min(0.04 + 0.25 * chips(0), size * 0.3) / Math.max(size, 0.01),
        Math.min((0.07 + 0.5 * chips(5)) * worn, size * 0.36) / Math.max(size, 0.01)
      ]
      const deep = -behind - 0.35
      const last = roof.high > roof.top + 0.02 ? close() : put(1, deep, 0.2, 0, 0.06)
      if (bed.kind === 0) return [put(0, deep, 0.15), put(0, null, 0.7, 0.03), put(1, null, 1, 0.05), last]
      return [
        put(0, deep, 0.15),
        put(0, null, 0.6, low * size),
        put(low, null, 0.95),
        ...inner.map(t => put(mix(low, 1 - high, t), null, 1)),
        put(1 - high, null, 1),
        put(1, null, 1, high * size * 0.9),
        last
      ]
    }

    // Every bed crosses the wall on a slant, from the rim down to the sand, and may come back where the road turns.
    const find = (height: number) => {
      let [low, high] = [0, beds.length - 1]
      while (low < high) {
        const half = (low + high + 1) >> 1
        if (beds[half]!.low <= height) low = half
        else high = half - 1
      }
      return low
    }
    const runs = new Map<number, [start: number, end: number][]>()
    for (let s = 1; s < length - 1; s++) {
      if (crest(s) < 1) continue
      const [from, worth] = level(s)
      const end = find(from + (crest(s) + 0.5) * worth)
      for (let index = find(from - 1.5); index <= end; index++) {
        const known = runs.get(index) ?? []
        const run = known.at(-1)
        if (run && s - run[1] < 4) run[1] = s
        else known.push([s, s])
        runs.set(index, known)
      }
    }
    for (const [index, stretches] of runs) for (const [start, end] of stretches) if (end > start) lay(index, start, end)
  }
  raise(-1)
  raise(1)
  return build()
}
