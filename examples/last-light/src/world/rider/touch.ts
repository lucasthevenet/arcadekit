import type { Ground } from "../../road/ground.ts"
import type { Vec } from "../mesh.ts"
import type { Bodies } from "./bodies.ts"
import { between, moved, type Solid } from "./solids.ts"

/** The round flesh of a body, or a corner of a board: a bar from one point to another, as the body sees them. */
export interface Flesh {
  readonly body: number
  readonly from: Vec
  readonly to: Vec
  readonly radius: number
  /** How well it holds on to what it slides over. */
  readonly grip: number
}

/** What a body has run into, and how fast that came. */
export interface Hit {
  readonly solid: Solid
  readonly speed: Vec
}

const { floor, max, min, sqrt } = Math

/** Metres between two places where the land is looked up. In between it is even. */
const grain = 0.16
/** What was too deep before comes out slowly, by its depth and metres a second, so nothing is shot out of the ground. */
const rise = (deep: number) => 0.4 + 50 * min(deep, 0.05)
/** How steeply the top of a box falls away at its edges. */
const round = 0.45
/** Numbers kept for each touch: normal, level along it, speed of what is touched, pressure and hold so far. */
const wide = 9

/** The land below a body, remembered in squares. A body lies on a few of them for seconds. */
function floorOf(ground: Ground) {
  const known = new Map<number, number>()
  const look = (i: number, j: number) => {
    const key = i * 0x100000 + j
    let y = known.get(key)
    if (y === undefined) known.set(key, (y = ground.height(i * grain, j * grain)))
    return y
  }
  /** Write the direction the land faces and how far along it the land lies to `out`. */
  return (x: number, z: number, out: Float64Array, to: number) => {
    const i = floor(x / grain)
    const j = floor(z / grain)
    const u = x / grain - i
    const w = z / grain - j
    const [a, b, c, d] = [look(i, j), look(i + 1, j), look(i, j + 1), look(i + 1, j + 1)]
    const y = (a * (1 - u) + b * u) * (1 - w) + (c * (1 - u) + d * u) * w
    const dx = ((b - a) * (1 - w) + (d - c) * w) / grain
    const dz = ((c - a) * (1 - u) + (d - b) * u) / grain
    const k = 1 / sqrt(dx * dx + 1 + dz * dz)
    out[to] = -dx * k
    out[to + 1] = k
    out[to + 2] = -dz * k
    out[to + 3] = (y - dx * x - dz * z) * k
  }
}

/** Keeps bodies out of the ground, out of everything solid, and out of each other. */
export function touching(world: Bodies, flesh: readonly Flesh[], ground: Ground) {
  const { at, turn, pastAt, pastTurn, speed, carry, push, yields } = world
  const level = floorOf(ground)
  const v = new Float64Array(18)
  /** The ends of every bar touch the ground on their own. An end that sits in another bar needs no touch. */
  const ends = flesh.flatMap(({ from, to, ...bar }, i) =>
    Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]) < 0.02
      ? [{ ...bar, bar: i, p: from }]
      : [{ ...bar, bar: i, p: from }, { ...bar, bar: i, p: to }]
  )
  /** Whatever is near: where it was, where it is, where it is in this step, and the bars that could reach it. */
  let near: { readonly then: Solid; readonly now: Solid; here: Solid; readonly bars: readonly Flesh[] }[] = []
  let span = 1
  let touches = new Float64Array(ends.length * wide)
  const spots = { body: [] as number[], p: [] as Vec[], radius: [] as number[], grip: [] as number[] }
  let count = 0
  /** 1 for every body that has something to lie on, and less the longer ago that was. */
  const rests = new Float64Array(world.count)
  /** How many of them, the first ones, touch the land and not a solid. */
  let landed = 0

  function note(body: number, p: Vec, radius: number, grip: number) {
    spots.body[count] = body
    spots.p[count] = p
    spots.radius[count] = radius
    spots.grip[count] = grip
    count++
    if (count * wide > touches.length) {
      const more = new Float64Array(touches.length * 2)
      more.set(touches)
      touches = more
    }
    return (count - 1) * wide
  }

  /** Remember only what a bar could reach on the way from `before` to `solids`, which takes `time` seconds. */
  function gather(before: readonly Solid[], solids: readonly Solid[], time: number) {
    span = time
    near = solids.flatMap(now => {
      const then = before.find(({ id }) => id === now.id) ?? now
      const [middle, size] = now.kind === "box"
        ? [now.at, Math.hypot(...now.half)]
        : [now.from, Math.hypot(...now.from.map((n, i) => n - now.to[i]!)) + now.radius]
      const way = Math.hypot(...moved(then, now, middle))
      const bars = flesh.filter(({ body }) => {
        const i = body * 3
        const own = Math.hypot(speed[i]!, speed[i + 1]!, speed[i + 2]!) * time
        return Math.hypot(at[i]! - middle[0], at[i + 1]! - middle[1], at[i + 2]! - middle[2]) < size + 0.6 + own + way
      })
      return bars.length > 0 ? [{ then, now, here: now, bars }] : []
    })
  }

  /** The nearest place of a solid, seen from the point in `v` at `from`. Gives the way out of it and how far out it is. */
  function nearest(solid: Solid, from: number, to: number) {
    const x = v[from]!
    const y = v[from + 1]!
    const z = v[from + 2]!
    if (solid.kind === "capsule") {
      const { from: a, to: b, radius } = solid
      const [lx, ly, lz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const t = max(0, min(1, ((x - a[0]) * lx + (y - a[1]) * ly + (z - a[2]) * lz) / (lx * lx + ly * ly + lz * lz || 1)))
      const [dx, dy, dz] = [x - a[0] - lx * t, y - a[1] - ly * t, z - a[2] - lz * t]
      const far = sqrt(dx * dx + dy * dy + dz * dz) || 1e-9
      v[to] = dx / far
      v[to + 1] = dy / far
      v[to + 2] = dz / far
      return far - radius
    }
    const { at: c, axes, half } = solid
    const [dx, dy, dz] = [x - c[0], y - c[1], z - c[2]]
    let [ox, oy, oz, square, side, least] = [0, 0, 0, 0, 0, Infinity]
    for (let i = 0; i < 3; i++) {
      const axis = axes[i]!
      const along = dx * axis[0] + dy * axis[1] + dz * axis[2]
      const over = along - max(-half[i]!, min(half[i]!, along))
      ox += axis[0] * over
      oy += axis[1] * over
      oz += axis[2] * over
      square += over * over
      const room = half[i]! - Math.abs(along)
      if (room < least) {
        least = room
        side = along < 0 ? -1 - i : 1 + i
      }
    }
    let far = -least
    if (square > 1e-12) {
      far = sqrt(square)
      v[to] = ox / far
      v[to + 1] = oy / far
      v[to + 2] = oz / far
    } else {
      const axis = axes[Math.abs(side) - 1]!
      for (let k = 0; k < 3; k++) v[to + k] = axis[k]! * Math.sign(side)
    }
    // The top of a car is round, so nobody stays lying on it.
    const top = axes[1]
    if (v[to]! * top[0] + v[to + 1]! * top[1] + v[to + 2]! * top[2] > 0.9) {
      const [right, back] = [axes[0], axes[2]]
      const a = (round * (dx * right[0] + dy * right[1] + dz * right[2])) / half[0]
      const b = (round * (dx * back[0] + dy * back[1] + dz * back[2])) / half[2]
      const k = 1 / sqrt(1 + a * a + b * b)
      for (let n = 0; n < 3; n++) v[to + n] = (top[n]! + right[n]! * a + back[n]! * b) * k
    }
    return far
  }

  /**
   * Find what each point is about to touch, `ago` seconds before the solids are where they are now. A touch that would
   * stop a body harder than `blow` metres a second is handed to `struck`, and then nothing else counts.
   */
  function find(
    ago: number, blow: number, struck: (body: number, p: Vec, way: Vec, closing: number, by: Hit | null) => void
  ) {
    count = 0
    for (let b = 0; b < rests.length; b++) rests[b]! *= 0.95
    for (const thing of near) thing.here = between(thing.then, thing.now, 1 - ago / span)
    let [hardest, hit] = [blow, -1]
    let by: Solid | null = null
    const weigh = (slot: number, body: number, solid: Solid | null) => {
      const i = body * 3
      const closing =
        (touches[slot + 4]! - speed[i]!) * touches[slot]! +
        (touches[slot + 5]! - speed[i + 1]!) * touches[slot + 1]! +
        (touches[slot + 6]! - speed[i + 2]!) * touches[slot + 2]!
      if (closing <= hardest) return
      hardest = closing
      hit = slot / wide
      by = solid
    }
    for (const { body, p, radius, grip } of ends) {
      const i = body * 3
      carry(turn, body, p[0], p[1], p[2], v, 0)
      const [x, y, z] = [at[i]! + v[0]!, at[i + 1]! + v[1]!, at[i + 2]! + v[2]!]
      level(x, z, v, 3)
      if (x * v[3]! + y * v[4]! + z * v[5]! - v[6]! > radius + 0.03) continue
      const slot = note(body, p, radius, grip)
      for (let k = 0; k < 4; k++) touches[slot + k] = v[3 + k]!
      for (let k = 4; k < wide; k++) touches[slot + k] = 0
      weigh(slot, body, null)
    }
    landed = count
    for (const { then, now, here: solid, bars } of near) for (const bar of bars) {
      const { body, from, to, radius } = bar
      const i = body * 3
      let t = 0.5
      const [lx, ly, lz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
      carry(turn, body, lx, ly, lz, v, 0)
      carry(turn, body, from[0], from[1], from[2], v, 3)
      const long = lx * lx + ly * ly + lz * lz
      const grip = sqrt(bar.grip * solid.grip)
      /** Look at the place `t` of the bar. */
      const look = () => {
        for (let k = 0; k < 3; k++) v[6 + k] = at[i + k]! + v[3 + k]! + v[k]! * t
        return nearest(solid, 6, 9)
      }
      const keep = (far: number) => {
        if (far > radius + 0.03) return
        const p: Vec = [from[0] + lx * t, from[1] + ly * t, from[2] + lz * t]
        const slot = note(body, p, radius, grip)
        for (let k = 0; k < 3; k++) touches[slot + k] = v[9 + k]!
        touches[slot + 3] = v[6]! * v[9]! + v[7]! * v[10]! + v[8]! * v[11]! - far
        const way = moved(then, now, [v[6]!, v[7]!, v[8]!])
        for (let k = 0; k < 3; k++) touches[slot + 4 + k] = way[k]! / span
        touches[slot + 7] = touches[slot + 8] = 0
        weigh(slot, body, solid)
      }
      let far = look()
      if (far - sqrt(long) / 2 > radius + 0.03) continue
      // The place of the bar that comes closest. There is only one, so half of what is left drops out each time.
      let [low, high] = [0, 1]
      for (let round = 0; round < 5 && long > 4e-4; round++) {
        const along = v[0]! * v[9]! + v[1]! * v[10]! + v[2]! * v[11]!
        if (Math.abs(along) < 1e-9) break
        if (along > 0) high = t
        else low = t
        t = (low + high) / 2
        far = look()
      }
      if (far > radius + 0.03) continue
      const first = t
      keep(far)
      if (long < 4e-4) continue
      for (t of [0, 1]) if (Math.abs(t - first) > 0.15) keep(look())
    }
    if (hit < 0) return
    const [slot, body, p] = [hit * wide, spots.body[hit]!, spots.p[hit]!]
    carry(turn, body, p[0], p[1], p[2], v, 0)
    const place: Vec = [at[body * 3]! + v[0]!, at[body * 3 + 1]! + v[1]!, at[body * 3 + 2]! + v[2]!]
    const three = (from: number): Vec => [touches[slot + from]!, touches[slot + from + 1]!, touches[slot + from + 2]!]
    struck(body, place, three(0), hardest, by && { solid: by, speed: three(4) })
  }

  /** Push every point out of what it touches, and let it hold on. `firm` makes everything hold on better. */
  function part(h: number, firm: number) {
    for (let n = 0; n < count; n++) {
      const slot = n * wide
      const body = spots.body[n]!
      const p = spots.p[n]!
      const radius = spots.radius[n]!
      const i = body * 3
      const nx = touches[slot]!
      const ny = touches[slot + 1]!
      const nz = touches[slot + 2]!
      carry(turn, body, p[0], p[1], p[2], v, 0)
      const deep = radius + touches[slot + 3]! - (at[i]! + v[0]!) * nx - (at[i + 1]! + v[1]!) * ny - (at[i + 2]! + v[2]!) * nz
      if (deep <= 0) continue
      const rx = v[0]! - nx * radius
      const ry = v[1]! - ny * radius
      const rz = v[2]! - nz * radius
      // The same spot of the skin at the beginning of the step tells how far it has moved.
      const back = body * 4
      const [a, b, c, w] = [-turn[back]!, -turn[back + 1]!, -turn[back + 2]!, turn[back + 3]!]
      const tx = 2 * (b * rz - c * ry)
      const ty = 2 * (c * rx - a * rz)
      const tz = 2 * (a * ry - b * rx)
      carry(pastTurn, body, rx + w * tx + b * tz - c * ty, ry + w * ty + c * tx - a * tz, rz + w * tz + a * ty - b * tx, v, 3)
      let sx = at[i]! + rx - pastAt[i]! - v[3]! - touches[slot + 4]! * h
      let sy = at[i + 1]! + ry - pastAt[i + 1]! - v[4]! - touches[slot + 5]! * h
      let sz = at[i + 2]! + rz - pastAt[i + 2]! - v[5]! - touches[slot + 6]! * h
      const sunk = sx * nx + sy * ny + sz * nz
      const out = min(deep, rise(deep) * h - sunk)
      if (out <= 0) continue
      const force = out / yields(body, rx, ry, rz, nx, ny, nz)
      push(body, rx, ry, rz, nx * force, ny * force, nz * force)
      touches[slot + 7]! += force
      rests[body] = 1
      sx -= nx * sunk
      sy -= ny * sunk
      sz -= nz * sunk
      const slid = sqrt(sx * sx + sy * sy + sz * sz)
      const left = spots.grip[n]! * firm * touches[slot + 7]! - touches[slot + 8]!
      if (slid < 1e-9 || left <= 0) continue
      sx /= slid
      sy /= slid
      sz /= slid
      const held = min(left, slid / yields(body, rx, ry, rz, sx, sy, sz))
      push(body, rx, ry, rz, -sx * held, -sy * held, -sz * held)
      touches[slot + 8]! += held
    }
  }

  /** How hard the land has carried the first few bodies in this step, in newtons. */
  function pressure(bodies: number, h: number) {
    let sum = 0
    for (let n = 0; n < landed; n++) if (spots.body[n]! < bodies) sum += touches[n * wide + 7]!
    return sum / (h * h)
  }
  return { gather, find, part, pressure, rests }
}

/** Two bars of one body that must not run through each other: an arm and the chest, a leg and the other one. */
export function apart(world: Bodies, pairs: readonly (readonly [Flesh, Flesh])[]) {
  const { at, turn, pastAt, pastTurn, carry, push, yields } = world
  const v = new Float64Array(12)
  const w = new Float64Array(6)
  /** How far a pair already overlaps at the start. It may keep that until it has let go. */
  const spare = new Float64Array(pairs.length)

  function part(h: number, first: boolean) {
    pairs.forEach(([one, two], n) => {
      const [i, j] = [one.body * 3, two.body * 3]
      carry(turn, one.body, one.from[0], one.from[1], one.from[2], v, 0)
      carry(turn, one.body, one.to[0], one.to[1], one.to[2], v, 3)
      carry(turn, two.body, two.from[0], two.from[1], two.from[2], v, 6)
      carry(turn, two.body, two.to[0], two.to[1], two.to[2], v, 9)
      const ax = v[3]! - v[0]!
      const ay = v[4]! - v[1]!
      const az = v[5]! - v[2]!
      const bx = v[9]! - v[6]!
      const by = v[10]! - v[7]!
      const bz = v[11]! - v[8]!
      const cx = at[i]! + v[0]! - at[j]! - v[6]!
      const cy = at[i + 1]! + v[1]! - at[j + 1]! - v[7]!
      const cz = at[i + 2]! + v[2]! - at[j + 2]! - v[8]!
      const aa = ax * ax + ay * ay + az * az || 1e-9
      const bb = bx * bx + by * by + bz * bz || 1e-9
      const ab = ax * bx + ay * by + az * bz
      const ac = ax * cx + ay * cy + az * cz
      const bc = bx * cx + by * cy + bz * cz
      const flat = aa * bb - ab * ab
      let s = flat > 1e-9 ? max(0, min(1, (ab * bc - ac * bb) / flat)) : 0.5
      const t = max(0, min(1, (ab * s + bc) / bb))
      s = max(0, min(1, (ab * t - ac) / aa))
      const x = cx + ax * s - bx * t
      const y = cy + ay * s - by * t
      const z = cz + az * s - bz * t
      const far = sqrt(x * x + y * y + z * z) || 1e-9
      const over = one.radius + two.radius - far
      if (first) spare[n] = max(0, over)
      else spare[n] = max(0, min(spare[n]! - 0.3 * h, over))
      const deep = over - spare[n]!
      if (deep <= 0) return
      const [nx, ny, nz] = [x / far, y / far, z / far]
      const [px, py, pz] = [v[0]! + ax * s, v[1]! + ay * s, v[2]! + az * s]
      const [qx, qy, qz] = [v[6]! + bx * t, v[7]! + by * t, v[8]! + bz * t]
      // As with the ground, they part slowly: what they have already moved in this step counts.
      const [a, b, c, d] = [one.from, one.to, two.from, two.to]
      carry(pastTurn, one.body, a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, w, 0)
      carry(pastTurn, two.body, c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t, c[2] + (d[2] - c[2]) * t, w, 3)
      const parted =
        (at[i]! + px - pastAt[i]! - w[0]! - at[j]! - qx + pastAt[j]! + w[3]!) * nx +
        (at[i + 1]! + py - pastAt[i + 1]! - w[1]! - at[j + 1]! - qy + pastAt[j + 1]! + w[4]!) * ny +
        (at[i + 2]! + pz - pastAt[i + 2]! - w[2]! - at[j + 2]! - qz + pastAt[j + 2]! + w[5]!) * nz
      const out = min(deep, rise(deep) * h - parted)
      if (out <= 0) return
      const k = out / (yields(one.body, px, py, pz, nx, ny, nz) + yields(two.body, qx, qy, qz, nx, ny, nz))
      push(one.body, px, py, pz, nx * k, ny * k, nz * k)
      push(two.body, qx, qy, qz, -nx * k, -ny * k, -nz * k)
    })
  }
  part(0, true)
  return { part: (h: number) => part(h, false) }
}
