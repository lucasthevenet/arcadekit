import { add, cross, normalize, scale, sub, type Frame, type V3 } from "../rig/math.ts"
import { sagiBoxes } from "../rig/sagi.ts"
import { tetsuBoxes } from "../rig/tetsu.ts"
import { propBoxes } from "../view/stage.ts"
import { kinds, palmSlot, parts, partCount, slotsPerFighter, type Box } from "../rig/parts.ts"
import { limits, offsets, sceneFloats, strides } from "./layout.ts"
import type { Body, Camera, Shot } from "./shot.ts"

export const boxesOf = (look: 0 | 1) => (look === 0 ? sagiBoxes : tetsuBoxes)

export const propSlot = 2 * slotsPerFighter
export const propBoxOf = (kind: number) => propBoxes[kind]!

/** Packs a shot into the one uniform buffer that every pass reads. */
export class SceneBuffer {
  readonly data = new Float32Array(sceneFloats)
  #frame = 0
  #before = new Float32Array(limits.parts * 12)
  #had = new Uint8Array(limits.parts)
  #cords = new Float32Array(limits.cords * 3)

  get frame() {
    return this.#frame
  }

  write(shot: Shot, render: readonly [number, number], output: readonly [number, number], jitter: readonly [number, number], quality: number) {
    const { data } = this
    const fresh = this.#frame === 0 || shot.cut
    if (!fresh) data.copyWithin(offsets.before, offsets.camera, offsets.camera + strides.camera)
    this.#camera(offsets.camera, shot.camera, output[0] / output[1], jitter)
    if (fresh) data.copyWithin(offsets.before, offsets.camera, offsets.camera + strides.camera)
    const m = shot.mood
    data.set([render[0], render[1], 1 / render[0], 1 / render[1]], offsets.size)
    data.set([shot.seconds, shot.step, this.#frame, quality], offsets.clock)
    data.set([...normalize(m.sun), m.sunSoftness], offsets.sun)
    data.set([...m.sunColor, m.sunDisc], offsets.sunColor)
    data.set([...m.ambient, shot.finish.exposure], offsets.ambient)
    data.set([...m.fog, m.fogDensity], offsets.fog)
    data.set([m.rain, m.wind, m.lightning, m.mist], offsets.weather)
    data.set([m.stage, 0, 5, 0], offsets.stage)

    let part = 0
    let group = 0
    let wound = 0
    const cordCounts = [0, 0]
    shot.bodies.forEach((body, who) => {
      const first = part
      const lo: [number, number, number] = [1e9, 1e9, 1e9]
      const hi: [number, number, number] = [-1e9, -1e9, -1e9]
      for (let i = 0; i < partCount; i++) {
        const from = wound
        for (const w of body.wounds) {
          if (w.part !== i || wound >= limits.wounds) continue
          data.set([...w.at, w.radius, w.gold, w.heat, wound, w.hole], offsets.wounds + wound * strides.wound)
          wound++
        }
        const spec = parts[i]!
        let slot = who * slotsPerFighter + i
        let kind = spec.kind
        if (kind === "fist" && (spec.side === 1 ? body.palms.L : body.palms.R)) {
          kind = "palm"
          slot = who * slotsPerFighter + (spec.side === 1 ? palmSlot.L : palmSlot.R)
        }
        this.#part(part++, body.frames[i]!, boxesOf(body.look)[kind], slot, kinds.indexOf(kind), body.look, body.heat, from, wound - from, fresh, lo, hi)
      }
      this.#group(group++, first, part - first, lo, hi)
      this.#cord(who, body, cordCounts, fresh)
    })
    for (const prop of shot.props) {
      if (part >= limits.parts || group >= limits.groups) break
      const lo: [number, number, number] = [1e9, 1e9, 1e9]
      const hi: [number, number, number] = [-1e9, -1e9, -1e9]
      this.#part(part, prop.frame, propBoxOf(prop.kind), propSlot + prop.kind, prop.kind, 2, 0, 0, 0, fresh, lo, hi)
      this.#group(group++, part++, 1, lo, hi)
    }
    this.#had.fill(1, 0, part)
    this.#had.fill(0, part)
    const lights = Math.min(shot.lights.length, limits.lights)
    for (let i = 0; i < lights; i++) {
      const light = shot.lights[i]!
      data.set([...light.at, light.radius, ...light.color, 0], offsets.lights + i * strides.light)
    }
    data.set([group, lights, cordCounts[0]!, cordCounts[1]!], offsets.counts)
    this.#frame++
  }

  #camera(at: number, camera: Camera, aspect: number, jitter: readonly [number, number]) {
    const forward = normalize(sub(camera.target, camera.eye))
    const flat = normalize(cross(forward, [0, 1, 0]))
    const above = cross(flat, forward)
    const c = Math.cos(camera.roll)
    const s = Math.sin(camera.roll)
    const right = add(scale(flat, c), scale(above, s))
    const up = add(scale(above, c), scale(flat, -s))
    this.data.set(
      [...camera.eye, Math.tan(camera.fov / 2), ...right, aspect, ...up, jitter[0], ...forward, jitter[1]],
      at
    )
  }

  #group(i: number, first: number, count: number, lo: V3, hi: V3) {
    this.data.set([...lo, first, ...hi, count], offsets.groups + i * strides.group)
  }

  #part(
    i: number, frame: Frame, box: Box, slot: number, kind: number, look: number, heat: number, wound: number, wounds: number,
    fresh: boolean, lo: [number, number, number], hi: [number, number, number]
  ) {
    const { data } = this
    const { x, y, z, at } = frame
    const [cx, cy, cz] = box.centre
    const [hx, hy, hz] = box.half
    const o = offsets.parts + i * strides.part
    // The middle of the brick in the world, which is where its own coordinates start.
    const mx = at[0] + x[0] * cx + y[0] * cy + z[0] * cz
    const my = at[1] + x[1] * cx + y[1] * cy + z[1] * cz
    const mz = at[2] + x[2] * cx + y[2] * cy + z[2] * cz
    data.set([
      x[0], x[1], x[2], -(x[0] * mx + x[1] * my + x[2] * mz),
      y[0], y[1], y[2], -(y[0] * mx + y[1] * my + y[2] * mz),
      z[0], z[1], z[2], -(z[0] * mx + z[1] * my + z[2] * mz)
    ], o)
    const now = [x[0], y[0], z[0], mx, x[1], y[1], z[1], my, x[2], y[2], z[2], mz]
    if (fresh || !this.#had[i]) data.set(now, o + 12)
    else data.set(this.#before.subarray(i * 12, i * 12 + 12), o + 12)
    this.#before.set(now, i * 12)
    data.set([hx, hy, hz, slot, cx, cy, cz, look, heat, kind, wound, wounds], o + 24)
    const middle = [mx, my, mz]
    for (let axis = 0; axis < 3; axis++) {
      const reach = Math.abs(x[axis]!) * hx + Math.abs(y[axis]!) * hy + Math.abs(z[axis]!) * hz
      lo[axis] = Math.min(lo[axis]!, middle[axis]! - reach)
      hi[axis] = Math.max(hi[axis]!, middle[axis]! + reach)
    }
  }

  #cord(who: number, body: Body, counts: number[], fresh: boolean) {
    const { data } = this
    const room = limits.cords / 2
    const count = Math.min(body.cords.length, room)
    counts[who] = count
    const lo: [number, number, number] = [1e9, 1e9, 1e9]
    const hi: [number, number, number] = [-1e9, -1e9, -1e9]
    for (let i = 0; i < count; i++) {
      const { a, b, radius } = body.cords[i]!
      const n = who * room + i
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as const
      const was = this.#cords
      const move = fresh ? [0, 0, 0] : [mid[0] - was[n * 3]!, mid[1] - was[n * 3 + 1]!, mid[2] - was[n * 3 + 2]!]
      was.set(mid, n * 3)
      data.set([...a, radius, ...b, radius, move[0]!, move[1]!, move[2]!, 0], offsets.cords + n * strides.cord)
      for (let axis = 0; axis < 3; axis++) {
        lo[axis] = Math.min(lo[axis]!, a[axis]!, b[axis]!)
        hi[axis] = Math.max(hi[axis]!, a[axis]!, b[axis]!)
      }
    }
    const centre = count ? scale(add(lo, hi), 0.5) : [0, -100, 0] as const
    const radius = count ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + 0.05 : 0
    data.set([...centre, radius], offsets.cordBox + who * 4)
  }
}
