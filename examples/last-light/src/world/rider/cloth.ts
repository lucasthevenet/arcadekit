import { add, dot, sub, unit, type Vec } from "../mesh.ts"
import { noise } from "../noise.ts"
import { hang } from "./body.ts"
import { boneIndex, bones, rest, type Bone } from "./bones.ts"
import { shirt } from "./clothes.ts"
import { between, neighbours, relax, skin, type Sheet } from "./form.ts"
import type { Skeleton } from "./pose.ts"
import { carry, turned } from "./turn.ts"

/** Metres between two points of the net. */
const mesh = 0.046

/** The same net for every rider: a coarse copy of the shirt, its threads, and how freely each point hangs. */
export interface Net extends Sheet {
  readonly count: number
  readonly owners: Uint8Array
  readonly shares: Uint8Array
  readonly loose: Float32Array
  /** Pairs of points and the length of cloth between them. */
  readonly threads: Uint32Array
  readonly lengths: Float32Array
  /** Pairs that lie one point apart. They keep the cloth from folding sharply. */
  readonly stays: Uint32Array
  readonly spans: Float32Array
}

/** How freely a point of the shirt hangs: tight over the shoulders, loose at the hem and at the ends of the sleeves. */
export function looseness(x: number, y: number, z: number) {
  const out = Math.abs(x)
  const smooth = (a: number, b: number, t: number) => {
    const k = Math.min(1, Math.max(0, (t - a) / (b - a)))
    return k * k * (3 - 2 * k)
  }
  const sleeve = smooth(0.24, 0.36, out) * (0.45 + 0.35 * smooth(1.32, 1.18, y))
  const trunk = (z > 0 ? 0.25 : 0.32) + 0.7 * smooth(1.26, 0.88, y)
  const yoke = smooth(1.46, 1.33, y)
  return Math.max(0.03, Math.max(sleeve, trunk * smooth(0.3, 0.22, out) * yoke))
}

export function weaveNet(): Net {
  const garment = { ...shirt, cell: mesh }
  const sheet = skin(garment)
  const { positions, triangles } = sheet
  const count = positions.length / 3
  const at = (v: number) => positions.subarray(v * 3, v * 3 + 3) as unknown as Vec
  const { starts, others } = neighbours(count, triangles)
  const threads: number[] = []
  const stays: number[] = []
  for (let v = 0; v < count; v++) {
    const near = others.subarray(starts[v]!, starts[v + 1]!)
    for (const other of near) if (other > v) threads.push(v, other)
    // Of the points beyond the neighbours, take those that lie straight across this one.
    for (const a of near) {
      for (const b of near) {
        if (b <= a) continue
        const [p, q] = [unit(sub(at(a), at(v))), unit(sub(at(b), at(v)))]
        if (p[0] * q[0] + p[1] * q[1] + p[2] * q[2] < -0.86) stays.push(a, b)
      }
    }
  }
  const span = (pairs: readonly number[]) =>
    Float32Array.from({ length: pairs.length / 2 }, (_, i) => {
      return Math.hypot(...sub(at(pairs[i * 2]!), at(pairs[i * 2 + 1]!)))
    })
  return {
    ...sheet,
    ...hang(sheet, garment),
    count,
    loose: Float32Array.from({ length: count }, (_, v) => looseness(...at(v))),
    threads: Uint32Array.from(threads),
    lengths: span(threads),
    stays: Uint32Array.from(stays),
    spans: span(stays)
  }
}

/** How many points of the net hold one point of a finer shirt. */
const tied = 8

/** For every point of a finer shirt, the nearest points of the net and their shares, both in 16 bits. */
export function tie(net: Net, shirtPoints: Float32Array, count: number) {
  const ties = new Uint16Array(count * tied * 2)
  const near = new Float64Array(tied + 1)
  const names = new Int32Array(tied + 1)
  for (let v = 0; v < count; v++) {
    const [x, y, z] = shirtPoints.subarray(v * 3, v * 3 + 3) as unknown as Vec
    near.fill(Infinity)
    for (let n = 0; n < net.count; n++) {
      const dx = net.positions[n * 3]! - x
      const dy = net.positions[n * 3 + 1]! - y
      const dz = net.positions[n * 3 + 2]! - z
      const d = dx * dx + dy * dy + dz * dz
      if (d >= near[tied]!) continue
      let i = tied
      while (i > 0 && near[i - 1]! > d) {
        near[i] = near[i - 1]!
        names[i] = names[--i]!
      }
      near[i] = d
      names[i] = n
    }
    // A share fades to nothing before its point is replaced by another, so the cloth has no seams.
    const parts = Array.from({ length: tied }, (_, i) => (1 - near[i]! / near[tied]!) ** 3 + 1e-5)
    const total = parts.reduce((sum, part) => sum + part, 0)
    parts.forEach((part, i) => {
      ties[(v * 2) * tied + i] = names[i]!
      ties[(v * 2 + 1) * tied + i] = Math.round((part / total) * 65535)
    })
  }
  return ties
}

/** The body and the jeans under the shirt, as round bars a finger wider than they look. */
const flesh: readonly (readonly [bone: Bone, from: Vec, to: Vec, radius: number])[] = [
  ["upperL", between(rest.upperL, rest.foreL, 0.35), rest.foreL, 0.056],
  ["upperR", between(rest.upperR, rest.foreR, 0.35), rest.foreR, 0.056],
  ["pelvis", [-0.07, 0.9, 0.018], [-0.065, 0.99, 0.016], 0.121],
  ["pelvis", [0.07, 0.9, 0.018], [0.065, 0.99, 0.016], 0.121],
  ["pelvis", [0, 0.98, 0.032], [0, 0.85, 0.046], 0.116],
  ["hipL", [-0.076, 0.945, 0.058], [-0.084, 0.82, 0.056], 0.121],
  ["hipR", [0.076, 0.945, 0.058], [0.084, 0.82, 0.056], 0.121],
  ["thighL", rest.thighL, between(rest.thighL, rest.shinL, 0.55), 0.106],
  ["thighR", rest.thighR, between(rest.thighR, rest.shinR, 0.55), 0.106],
  ["waist", [-0.058, 1.01, 0.008], [-0.055, 1.13, 0.01], 0.108],
  ["waist", [0.058, 1.01, 0.008], [0.055, 1.13, 0.01], 0.108],
  ["ribs", [-0.06, 1.15, 0.012], [-0.065, 1.26, 0.012], 0.107],
  ["ribs", [0.06, 1.15, 0.012], [0.065, 1.26, 0.012], 0.107],
  ["chest", [-0.07, 1.27, 0.014], [-0.07, 1.36, 0.016], 0.109],
  ["chest", [0.07, 1.27, 0.014], [0.07, 1.36, 0.016], 0.109]
]
/** The arms come first in that list. They do not push the shoulders, which hang from them. The seat follows. */
const armBars = 2
export const seatBars = 7

const gravity = 9.81

/** One shirt in the air. Everything happens in the frame of the ride, where the air streams past. */
export function shirtOf(net: Net, seed: number) {
  const { count, positions, triangles, loose } = net
  const ring = neighbours(count, triangles)
  const make = () => new Float32Array(count * 3)
  const [place, speed, past, goal, moved] = [make(), make(), make(), make(), make()]
  const [normal, push] = [make(), make()]
  const bars = new Float64Array(flesh.length * 8)
  /** What the shader adds to the skinned shirt. */
  const offsets = new Float32Array(count * 4)
  let clock = seed * 3.1

  function settle(pairs: Uint32Array, sizes: Float32Array, pull: number, shove: number) {
    for (let i = 0; i < sizes.length; i++) {
      const a = pairs[i * 2]! * 3
      const b = pairs[i * 2 + 1]! * 3
      const dx = place[b]! - place[a]!
      const dy = place[b + 1]! - place[a + 1]!
      const dz = place[b + 2]! - place[a + 2]!
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
      const over = d - sizes[i]!
      const k = (over * (over > 0 ? pull : shove) * 0.5) / d
      place[a]! += dx * k
      place[a + 1]! += dy * k
      place[a + 2]! += dz * k
      place[b]! -= dx * k
      place[b + 1]! -= dy * k
      place[b + 2]! -= dz * k
    }
  }

  /** Which way the cloth faces, and how hard the air pushes there: eddies travel down it at part of the wind's speed. */
  function feel(air: Vec, drag: Vec) {
    normal.fill(0)
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]! * 3
      const b = triangles[i + 1]! * 3
      const c = triangles[i + 2]! * 3
      const ux = place[b]! - place[a]!
      const uy = place[b + 1]! - place[a + 1]!
      const uz = place[b + 2]! - place[a + 2]!
      const wx = place[c]! - place[a]!
      const wy = place[c + 1]! - place[a + 1]!
      const wz = place[c + 2]! - place[a + 2]!
      const nx = uy * wz - uz * wy
      const ny = uz * wx - ux * wz
      const nz = ux * wy - uy * wx
      for (let corner = 0; corner < 3; corner++) {
        const v = corner === 0 ? a : corner === 1 ? b : c
        normal[v]! += nx
        normal[v + 1]! += ny
        normal[v + 2]! += nz
      }
    }
    const wind = Math.hypot(...air)
    const [ax, ay, az] = unit(air)
    for (let v = 0; v < count; v++) {
      const at = v * 3
      const l = loose[v]!
      const size = 1 / (Math.sqrt(normal[at]! ** 2 + normal[at + 1]! ** 2 + normal[at + 2]! ** 2) || 1)
      const nx = normal[at]! * size
      const ny = normal[at + 1]! * size
      const nz = normal[at + 2]! * size
      const along = place[at]! * ax + place[at + 1]! * ay + place[at + 2]! * az
      const eddy = noise(place[at]! * 7 + seed, place[at + 1]! * 7 - clock * 2.1, along * 6 - clock * wind * 0.38)
      const head = Math.max(0, -(nx * ax + ny * ay + nz * az))
      const blow = wind * wind * (eddy * 0.22 - head * 0.09 + 0.035) * (0.2 + l)
      const rub = 0.9 * l
      push[at] = nx * blow + rub * air[0] - drag[0] * l
      push[at + 1] = ny * blow + rub * air[1] - (gravity + drag[1]) * l
      push[at + 2] = nz * blow + rub * air[2] - drag[2] * l
    }
  }

  function advance(h: number, free: number) {
    for (let v = 0; v < count; v++) {
      const l = loose[v]!
      const w = (58 - 47 * l) * (1 - 0.86 * free)
      const damp = 2 * w * (0.75 - 0.5 * l) + 2 + free * 2
      for (let at = v * 3; at < v * 3 + 3; at++) {
        speed[at]! += h * (w * w * (goal[at]! - place[at]!) - damp * speed[at]! + push[at]!)
        past[at] = place[at]!
        place[at]! += speed[at]! * h
      }
    }
    settle(net.threads, net.lengths, 0.9, 0.12)
    settle(net.stays, net.spans, 0.2, 0.18)
    settle(net.threads, net.lengths, 0.9, 0.12)
    for (let v = 0; v < count; v++) {
      const at = v * 3
      let x = place[at]!
      let y = place[at + 1]!
      let z = place[at + 2]!
      const l = loose[v]!
      for (let bar = l > 0.1 ? 0 : armBars * 8; bar < bars.length; bar += 8) {
        const px = x - bars[bar]!
        const py = y - bars[bar + 1]!
        const pz = z - bars[bar + 2]!
        const bx = bars[bar + 3]!
        const by = bars[bar + 4]!
        const bz = bars[bar + 5]!
        const radius = bars[bar + 6]!
        const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) * bars[bar + 7]!))
        const qx = px - bx * t
        const qy = py - by * t
        const qz = pz - bz * t
        const d2 = qx * qx + qy * qy + qz * qz
        if (d2 >= radius * radius || d2 < 1e-8) continue
        const k = radius / Math.sqrt(d2) - 1
        x += qx * k
        y += qy * k
        z += qz * k
      }
      // Cloth never strays far from where the body holds it.
      const most = (0.012 + 0.085 * l) * (1 + free * 2)
      const ox = x - goal[at]!
      const oy = y - goal[at + 1]!
      const oz = z - goal[at + 2]!
      const k = Math.min(1, most / (Math.sqrt(ox * ox + oy * oy + oz * oz) || 1))
      place[at] = goal[at]! + ox * k
      place[at + 1] = goal[at + 1]! + oy * k
      place[at + 2] = goal[at + 2]! + oz * k
      for (let axis = at; axis < at + 3; axis++) speed[axis] = (place[axis]! - past[axis]!) / h
    }
  }

  /**
   * `air` is the wind in the frame of the ride, `drag` what the bend and the brakes do to everything in it, and
   * `free` lets go of the drawn shape, for a body that tumbles.
   */
  function step({ turns, places }: Skeleton, air: Vec, drag: Vec, free: number, dt: number, cut: boolean) {
    const moves = turns.map((q, i) => sub(places[i]!, turned(q, rest[bones[i]!])))
    for (let v = 0; v < count; v++) {
      const at = v * 3
      goal.set(carry(turns, moves, net.owners, net.shares, v * 4, positions.subarray(at, at + 3) as unknown as Vec), at)
    }
    if (cut) {
      place.set(goal)
      speed.fill(0)
    }
    flesh.forEach(([bone, from, to, radius], i) => {
      const index = boneIndex[bone]
      const a = add(moves[index]!, turned(turns[index]!, from))
      const along = sub(add(moves[index]!, turned(turns[index]!, to)), a)
      bars.set([...a, ...along, radius, 1 / dot(along, along)], i * 8)
    })
    // After a jump the shirt is given a moment to find its folds.
    const blows = cut ? 24 : dt > 0 ? 1 : 0
    const time = cut ? 1 / 60 : dt
    const steps = Math.min(10, Math.ceil(time * 230))
    for (let blow = 0; blow < blows; blow++) {
      clock += time
      feel(air, drag)
      for (let n = 0; n < steps; n++) advance(time / steps, free)
    }
    // Cloth that a thigh sweeps aside may slip from one side of it to the other, but not from one picture to the next.
    const most = cut ? Infinity : 2.4 * dt
    for (let v = 0; v < count; v++) {
      const at = v * 3
      const x = place[at]! - goal[at]! - moved[at]!
      const y = place[at + 1]! - goal[at + 1]! - moved[at + 1]!
      const z = place[at + 2]! - goal[at + 2]! - moved[at + 2]!
      const k = Math.min(1, most / (Math.sqrt(x * x + y * y + z * z) || 1))
      moved[at]! += x * k
      moved[at + 1]! += y * k
      moved[at + 2]! += z * k
      if (k === 1) continue
      for (let axis = at; axis < at + 3; axis++) place[axis] = goal[axis]! + moved[axis]!
    }
    // Folds as narrow as the net itself are its own noise.
    const soft = relax(moved, 3, ring, 0.4)
    for (let i = 0, v = 0; i < soft.length; i += 3, v += 4) offsets.set(soft.subarray(i, i + 3), v)
  }
  /** Bars of 8 numbers for the seat: where one starts, where it leads, its radius, and one over its length squared. */
  const seat = bars.subarray(armBars * 8, (armBars + seatBars) * 8)
  return { step, offsets, seat }
}
export type Shirt = ReturnType<typeof shirtOf>
