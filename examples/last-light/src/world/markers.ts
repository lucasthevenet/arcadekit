import { mix, place } from "../road/road.ts"
import { marker } from "./furniture.ts"
import type { Base, Layer } from "./layer.ts"
import { add, scale, unit, type Vec } from "./mesh.ts"
import { turned, type Turn } from "./rider/turn.ts"
import type { Riders } from "./riders.ts"
import { moving, upright, type Copy, type SolidPipelines } from "./solid.ts"
import type { Site } from "./themes.ts"

/** Metres that a post stands out of the ground, and half of its width. */
const [high, thick] = [0.88, 0.05]
/** Radians from which on it no longer springs back but falls. */
const broken = 0.3
/** Metres of road before and behind the player along which they are drawn. */
const reach = 300

/** Bars that make up a rider. */
const limbs = 16

/** How a post leans that somebody has run into: which way, by how many radians, and how fast that grows. */
interface Lean {
  readonly way: Vec
  /** The angle at which it lies on the ground. */
  readonly flat: number
  angle: number
  rate: number
}

/** Metres from a point to the skin of the bar at `i`, on its way from one picture to the next. */
function gap(p: Vec, was: Float32Array, now: Float32Array, i: number, share: number) {
  const at = (k: number) => mix(was[i + k]!, now[i + k]!, share)
  const [x, y, z] = [at(0), at(1), at(2)]
  const [dx, dy, dz] = [at(4) - x, at(5) - y, at(6) - z]
  const along = ((p[0] - x) * dx + (p[1] - y) * dy + (p[2] - z) * dz) / (dx * dx + dy * dy + dz * dz || 1)
  const t = Math.min(1, Math.max(0, along))
  return Math.hypot(p[0] - x - dx * t, p[1] - y - dy * t, p[2] - z - dz * t) - now[i + 3]!
}

/** The white posts at the edge of the road. Whoever touches one lays it over in the direction he goes, on his board too. */
export function toppling({ course: { road }, ground, verge }: Site) {
  const posts = verge.reflectors.map(({ s, u }, id) => {
    const [x, , z] = place(road, s, u)
    const at: Vec = [x, ground.height(x, z), z]
    return { id, s, copy: { ...upright(at, road.at(s).heading), id } }
  })
  const leans = new Map<number, Lean>()
  /** Where the bars were in the picture before. */
  let past = new Float32Array()

  const tip = (at: Vec, { way, angle }: Lean, share: number) =>
    add(at, add(scale(way, Math.sin(angle) * high * share), [0, Math.cos(angle) * high * share, 0]))

  /** Lay over what the bars of one rider, from the number at `from` on, have met since the last picture. */
  function meet(bars: Float32Array, from: number) {
    const to = from + limbs * 8
    for (const { id, copy: { at } } of posts) {
      if (Math.hypot(at[0] - bars[from]!, at[2] - bars[from + 2]!) > 3) continue
      for (let i = from; i < to; i += 8) {
        const went: Vec = [bars[i]! - past[i]!, 0, bars[i + 2]! - past[i + 2]!]
        const far = Math.hypot(...went)
        const steps = Math.min(12, Math.ceil(far / 0.1)) || 1
        for (let step = 1; step <= steps; step++) {
          const cuts = (lean: Lean) =>
            [0.2, 0.4, 0.6, 0.8, 1].some(share => gap(tip(at, lean, share), past, bars, i, step / steps) < thick)
          let lean = leans.get(id)
          if (!lean) {
            const way = far > 1e-3 ? scale(went, 1 / far) : unit([at[0] - bars[i]!, 0, at[2] - bars[i + 2]! + 1e-6])
            const falls = at[1] - ground.height(at[0] + way[0] * high, at[2] + way[2] * high)
            lean = { way, flat: Math.PI / 2 - 0.03 + Math.atan(falls / high), angle: 0, rate: 0 }
            if (!cuts(lean)) continue
            leans.set(id, lean)
          }
          while (lean.angle < lean.flat && cuts(lean)) {
            lean.angle = Math.min(lean.flat, lean.angle + 0.05)
            lean.rate = 3
          }
        }
      }
    }
  }

  return {
    /** Move on by `dt` seconds. */
    step(bars: Float32Array, dt: number, cut: boolean) {
      if (cut) leans.clear()
      if (cut || past.length === 0) past = bars.slice()
      for (const lean of leans.values()) {
        lean.rate += (lean.angle > broken ? 17 * Math.sin(lean.angle) : -80 * lean.angle) * dt
        lean.rate *= Math.exp(-3 * dt)
        lean.angle = Math.min(lean.flat, Math.max(0, lean.angle + lean.rate * dt))
      }
      for (let from = 0; from < bars.length; from += limbs * 8) meet(bars, from)
      past.set(bars)
    },
    /** How the posts around a place of the road stand. */
    around: (from: number): readonly (Copy & { readonly id: number })[] =>
      posts.flatMap(({ id, s, copy }) => {
        if (Math.abs(s - from) > reach) return []
        const lean = leans.get(id)
        if (!lean) return [copy]
        const half = Math.sin(lean.angle / 2)
        const turn: Turn = [lean.way[2] * half, 0, -lean.way[0] * half, Math.cos(lean.angle / 2)]
        const [x, y, z] = [copy.x, copy.y, copy.z].map(axis => turned(turn, axis)) as [Vec, Vec, Vec]
        return [{ ...copy, x, y, z }]
      })
  }
}

export function markers(base: Base, site: Site, solid: SolidPipelines, people: Riders): Layer {
  const posts = toppling(site)
  const shape = moving(base, solid, "marker", marker(), site.verge.reflectors.length, 1)
  return {
    ...shape.layer,
    prepare(picture) {
      posts.step(people.now().bars, picture.dt, picture.cut)
      shape.place(picture, posts.around(picture.state.player.s))
    }
  }
}
