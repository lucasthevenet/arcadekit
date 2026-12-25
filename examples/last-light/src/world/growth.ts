import { mix } from "../road/road.ts"
import { add, builder, cross, Kind, scale, sub, unit, type Mesh, type Surface, type Vec } from "./mesh.ts"
import { noise, random } from "./noise.ts"
import type { Detail } from "./solid.ts"

/** A cushion of leaves: the shape crowns and bushes are put together from. */
export interface Pad {
  readonly at: Vec
  readonly size: Vec
}
export interface Limb {
  readonly path: readonly Vec[]
  readonly thick: number
}
/** One plant as a skeleton. Every level of detail grows its leaves on the same one. */
export interface Frame {
  readonly limbs: readonly Limb[]
  readonly pads: readonly Pad[]
  /** The middle of the crown, which is dark, and its size. */
  readonly heart: Pad
}
export interface Foliage {
  readonly cards: number
  /** Length and width of a card in metres. A dozen leaves grow on each. */
  readonly card: readonly [number, number]
  /** 0 for broad leaves, 1 for needles. */
  readonly slender: number
  /** Colour of a leaf in the shade of the crown, and at its rim. */
  readonly deep: Vec
  readonly rim: Vec
  /** 1 lays cards along the cushion, 0 lets them stand off it. */
  readonly lie: number
  readonly bark?: Vec
}

type Random = () => number
/** A number between -spread and spread. */
export const around = (r: Random, spread: number) => (r() - 0.5) * 2 * spread

/** A path that sets out one way, turns another way, and is not quite straight. */
export function crooked(r: Random, start: Vec, way: Vec, end: Vec, length: number, bow: number): Vec[] {
  const steps = 6
  const path = [start]
  let p = start
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1)
    const heading = unit(way.map((n, k) => mix(n, end[k]!, t) + around(r, bow)) as unknown as Vec)
    p = add(p, scale(heading, length / steps))
    path.push(p)
  }
  return path
}

/** A broad, gnarled tree with a round crown that lets the sky through. */
export function oak(seed: number): Frame {
  const r = random(seed)
  const height = 5.2 + 1.4 * r()
  const fork = 1.1 + 0.5 * r()
  const upward = (spread: number): Vec => [around(r, spread), 1, around(r, spread)]
  const trunk = crooked(r, [0, -0.3, 0], upward(0.3), upward(0.4), fork + 0.5, 0.22)
  const limbs: Limb[] = [{ path: trunk, thick: 0.27 + 0.06 * r() }]
  const pads: Pad[] = []
  const middle: Vec = [trunk.at(-1)![0] * 1.3, height * 0.62, trunk.at(-1)![2] * 1.3]
  const count = 6
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 2 * Math.PI + around(r, 0.4)
    const out: Vec = [Math.cos(angle), 0.65 + 0.5 * r(), Math.sin(angle)]
    const main = crooked(r, trunk[4 + (i % 2)]!, out, [out[0] * 0.6, 0.8, out[2] * 0.6], height * (0.42 + 0.14 * r()), 0.42)
    limbs.push({ path: main, thick: 0.13 })
    for (let k = 0; k < 3; k++) {
      const turn = angle + around(r, 1.3)
      const [x, z] = [Math.cos(turn), Math.sin(turn)]
      const twig = crooked(r, main[3 + k]!, [x, around(r, 0.6), z], [x, 0.4, z], 0.8 + 0.7 * r(), 0.4)
      limbs.push({ path: twig, thick: 0.045 })
      const size = 0.5 + 0.35 * r()
      pads.push({ at: twig.at(-1)!, size: [size, size * (0.6 + 0.25 * r()), size * (0.8 + 0.3 * r())] })
    }
    const size = 0.75 + 0.3 * r()
    pads.push({ at: main.at(-1)!, size: [size, size * 0.7, size] })
  }
  return { limbs, pads, heart: { at: middle, size: [2.6, height * 0.42, 2.6] } }
}

/** A low, round shrub of a few cushions that sit on the ground. */
export function shrub(seed: number, height: number, spread: number): Frame {
  const r = random(seed)
  const pads: Pad[] = []
  const limbs: Limb[] = []
  const count = 8
  for (let i = 0; i < count; i++) {
    const angle = i * 2.4 + around(r, 0.5)
    const out = i ? spread * (0.3 + 0.55 * r()) : 0
    const size = spread * (0.34 + 0.2 * r())
    const at: Vec = [Math.cos(angle) * out, height * (i ? 0.34 + 0.3 * r() : 0.62), Math.sin(angle) * out]
    pads.push({ at, size: [size, Math.min(size * 0.85, height * 0.42), size] })
    const way: Vec = [Math.cos(angle) * 0.4, 1, Math.sin(angle) * 0.4]
    limbs.push({ path: crooked(r, [0, -0.1, 0], way, at, Math.hypot(...at) * 0.95, 0.2), thick: 0.018 })
  }
  return { limbs, pads, heart: { at: [0, height * 0.3, 0], size: [spread, height * 0.8, spread] } }
}

const lie = ({ at, size }: Pad, p: Vec) => sub(p, at).map((n, i) => n / size[i]!) as unknown as Vec

/**
 * Grow leaves on a skeleton. `share` is how many of its cards to draw. The others are left out one by one and the rest
 * grow and carry more twigs, so a crown keeps its outline, its density and the size of its leaves from level to level.
 */
export function foliage({ limbs, pads, heart }: Frame, kind: Foliage, seed: number, share: number): Mesh {
  const r = random(seed)
  const mesh = builder()
  const wood: Surface = { color: kind.bark ?? [0.21, 0.185, 0.165], rough: 0.95, kind: Kind.bark, sway: 0.1 }
  const sides = share > 0.5 ? 8 : share > 0.1 ? 5 : 3
  for (const { path, thick } of limbs) {
    if (thick < 0.06 && share < 0.1) continue
    const wide = (i: number) => thick * (1.15 - (0.95 * i) / (path.length - 1)) * (i ? 1 : 1.45)
    mesh.tube(path, wide, sides, (row): Surface => ({ ...wood, open: row > 3 ? 0.5 : 0.8 }))
  }

  // Far away the cards are few. A dark lump inside each cushion hides that one can see through it.
  // Farther still a single lump fills the crown.
  for (const { at, size: [across, up, deep] } of share > 0.3 ? [] : share > 0.11 ? pads : [heart]) {
    const rings = [-0.75, 0, 0.75].map(y =>
      Array.from({ length: 5 }, (_, k): Vec => {
        const [angle, wide] = [(k / 5) * 2 * Math.PI, Math.sqrt(1 - y * y) * 0.4]
        return add(at, [Math.cos(angle) * wide * across, y * 0.4 * up, -Math.sin(angle) * wide * deep])
      })
    )
    mesh.sheet(rings, { color: scale(kind.deep, 1.2), rough: 1, sway: 0.12, open: 0.3 }, { closed: true })
  }

  const area = pads.map(({ size: [x, y, z] }) => x * z + y * (x + z))
  const total = area.reduce((sum, n) => sum + n, 0)
  const grow = Math.sqrt(1 / share)
  const twigs = Math.round(grow)
  let left = 0
  pads.forEach((pad, i) => {
    const count = Math.round((kind.cards * area[i]!) / total)
    for (let k = 0; k < count; k++) {
      const [turn, rise, deep, own, spin] = [r() * 2 * Math.PI, r() * 2 - 1, r(), r(), r()]
      left += share
      if (left < 1) continue
      left -= 1
      const y = rise < -0.25 && own < 0.6 ? -rise : rise
      const wide = Math.sqrt(1 - y * y)
      const ball: Vec = [Math.cos(turn) * wide, y, Math.sin(turn) * wide]
      const lump = 1 + 0.35 * noise(ball[0] * 2.1 + i * 7, ball[1] * 2.1, ball[2] * 2.1)
      const out = (0.62 + 0.42 * Math.sqrt(deep)) * lump
      const at = add(pad.at, [ball[0] * pad.size[0] * out, ball[1] * pad.size[1] * out, ball[2] * pad.size[2] * out])
      const face = unit([ball[0] / pad.size[0], ball[1] / pad.size[1], ball[2] / pad.size[2]])
      const loose: Vec = [Math.cos(spin * 40), Math.sin(spin * 23) * 0.6 + 0.25, Math.sin(spin * 40)]
      const long = unit(add(scale(cross(face, loose), kind.lie), add(scale(face, 1.05 - kind.lie), scale(loose, 0.45))))
      const across = unit(cross(long, add(face, scale(loose, 0.7))))
      const crown = lie(heart, at)
      const normal = unit(add(add(scale(face, 0.8), scale(unit(crown), 0.7)), scale(cross(across, long), 0.35)))
      // The rim of a crown is thin and sees the sky, the middle and the underside do not.
      const rim = Math.min(1, Math.hypot(...crown))
      const open = Math.min(1, 0.1 + 0.6 * rim ** 3 + 0.24 * (face[1] + 0.4) + 0.16 * deep)
      const tone = Math.min(1, open * (0.55 + 0.7 * own))
      const color = kind.deep.map((n, c) => mix(n, kind.rim[c]!, tone)) as unknown as Vec
      const leaf: Surface = { color, rough: kind.slender, kind: Kind.leaf, sway: 0.13 + 0.03 * own, open }
      const surface: Surface = { ...leaf, out: rim * (0.8 + 0.2 * deep), twigs }
      const half = scale(long, kind.card[0] * 0.5 * grow * (0.75 + 0.5 * own))
      const side = scale(across, kind.card[1] * 0.5 * grow * (0.75 + 0.5 * own))
      // No corner reads exactly 0, which stands for a surface without leaves on it.
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
        mesh.vertex(add(at, add(scale(side, x!), scale(half, y!))), normal, surface, [0.505 + 0.495 * x!, 0.5 + 0.5 * y!])
      )
      mesh.triangle(corners[0]!, corners[1]!, corners[2]!)
      mesh.triangle(corners[0]!, corners[2]!, corners[3]!)
    }
  })
  return mesh.build()
}

/** The same plant for four distances in metres. Beyond `far` a tenth of its cards is enough, and at `gone` it goes. */
export const levels = (frame: Frame, leaves: Foliage, seed: number, near: number, far: number, gone = 420): Detail => [
  { mesh: foliage(frame, leaves, seed, 1), until: near },
  { mesh: foliage(frame, leaves, seed, 0.36), until: far },
  { mesh: foliage(frame, leaves, seed, 0.13), until: Math.min(gone, far * 2.2) },
  { mesh: foliage(frame, leaves, seed, 0.05), until: gone }
]

/**
 * A boulder: a ball cut by many planes, split along its beds, and a little worn at its edges. `detail` is how often its
 * faces are divided.
 */
export function boulder(seed: number, detail: number): Mesh {
  const r = random(seed)
  const cuts = Array.from({ length: 17 }, () => {
    const [turn, y] = [r() * 2 * Math.PI, r() * 1.7 - 0.7]
    const wide = Math.sqrt(1 - Math.min(1, y * y))
    return { way: [Math.cos(turn) * wide, y, Math.sin(turn) * wide] as Vec, far: 0.5 + 0.45 * r() }
  })
  const bed = unit([0.5 * (r() - 0.5), 1, 0.5 * (r() - 0.5)])
  const beds = 2.4 + 1.6 * r()
  const stretch: Vec = [0.8 + 0.5 * r(), 0.55 + 0.25 * r(), 0.75 + 0.35 * r()]
  const shape = (way: Vec): Vec => {
    let [far, second] = [1, 1]
    for (const cut of cuts) {
      const facing = way[0] * cut.way[0] + way[1] * cut.way[1] + way[2] * cut.way[2]
      const at = facing > 0.05 ? cut.far / facing : 9
      if (at < far) [far, second] = [at, far]
      else if (at < second) second = at
    }
    const worn = far - 0.03 * Math.max(0, 1 - (second - far) / 0.06)
    const rough = (scale: number) => noise(way[0] * scale + seed, way[1] * scale, way[2] * scale)
    // Beds stick out by turns, and between them runs a crack.
    const height = (way[0] * bed[0] + way[1] * bed[1] + way[2] * bed[2]) * far * beds + 0.25 * rough(1.7) + seed
    const [layer, within] = [Math.floor(height), height - Math.floor(height)]
    const crack = 0.09 * Math.max(0, 1 - Math.min(within, 1 - within) / 0.1)
    const out = worn * (1 + 0.09 * noise(layer * 5.3, seed) + 0.08 * rough(3) + 0.05 * rough(8)) - crack
    return [way[0] * out * stretch[0], way[1] * out * stretch[1], way[2] * out * stretch[2]]
  }
  const mesh = builder()
  // Six faces of a cube, blown up to a ball.
  const steps = 2 ** detail
  const slope = (n: number) => Math.tan((n * Math.PI) / 4)
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [-1, 1]) {
      if (axis === 1 && sign < 0) continue
      const way = (a: number, b: number): Vec => {
        const q = [0, 0, 0] as [number, number, number]
        q[axis] = sign
        q[(axis + 1) % 3] = slope(a) * sign
        q[(axis + 2) % 3] = slope(b)
        return unit(q)
      }
      const rows = Array.from({ length: steps + 1 }, (_, b) =>
        Array.from({ length: steps + 1 }, (_, a) => shape(way((a / steps) * 2 - 1, (b / steps) * 2 - 1)))
      )
      const e = 0.6 / steps
      const stone: Surface = { color: [0.3, 0.28, 0.255], rough: 0.9, kind: Kind.rock }
      mesh.sheet(rows, row => ({ ...stone, open: axis === 1 ? 1 : 0.45 + (0.5 * row) / steps }), {
        normal: (row, column) => {
          const [a, b] = [(column / steps) * 2 - 1, (row / steps) * 2 - 1]
          return cross(sub(shape(way(a + e, b)), shape(way(a - e, b))), sub(shape(way(a, b + e)), shape(way(a, b - e))))
        }
      })
    }
  }
  return mesh.build()
}

export const rock = (seed: number, near: number): Detail => [
  { mesh: boulder(seed, 4), until: near },
  { mesh: boulder(seed, 3), until: near * 3 },
  { mesh: boulder(seed, 2), until: near * 16 }
]
