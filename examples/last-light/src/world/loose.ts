import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { place, smooth } from "../road/road.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import { stone } from "./loose/stone.ts"
import { barrier, cone, sign } from "./loose/works.ts"
import { add, cross, scale, type Vec } from "./mesh.ts"
import type { PropState } from "./scene.ts"
import { moving, upright, type Copy, type SolidPipelines } from "./solid.ts"

type Placed = Copy & { readonly id: number }
const shapes = 4
const most = 40

/** Turn a vector around an axis of length one. */
function turn(v: Vec, axis: Vec, angle: number): Vec {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const along = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, along * (1 - c)))
}
const axes: readonly [Vec, Vec, Vec] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]

/** Things that move when they are hit: fallen stones and cones, and the board that warns of the roadworks. */
export async function loose(base: Base, course: Course, _ground: Ground, solid: SolidPipelines): Promise<Layer> {
  const { road } = course
  const stones = Array.from({ length: shapes }, (_, i) => moving(base, solid, `stone ${i}`, stone(i + 1), most, 0.7))
  const cones = moving(base, solid, "cone", cone(), most, 0.5)
  const signs = moving(base, solid, "sign", sign(), 1, 1.8)
  const barriers = moving(base, solid, "barrier", barrier(), 1, 1.3)
  const parts = [...stones, cones, signs, barriers]

  function fallen({ id, s, u, y, spin, size }: PropState): Placed {
    const { heading } = road.at(s)
    // A stone comes down the hill, across the road, so it turns about the way the road runs.
    const axis: Vec = [Math.sin(heading + (id % 3) * 0.35), 0, -Math.cos(heading + (id % 3) * 0.35)]
    const [x, yy, z] = axes.map(way => scale(turn(turn(way, [0.6, 0.64, 0.48], id * 2.4), axis, -spin), size)) as [Vec, Vec, Vec]
    const shade = 0.82 + 0.36 * ((id * 0.618) % 1)
    return { id, at: place(road, s, u, y), x, y: yy, z, tint: [shade, shade * 0.98, shade * 0.95] }
  }

  function standing({ id, s, u, y, spin }: PropState): Placed {
    const { heading } = road.at(s)
    // Each one goes over its own way, more or less down the road.
    const fall = heading + (((id * 0.618) % 1) - 0.5) * 2
    const across: Vec = [Math.cos(fall), 0, Math.sin(fall)]
    // On its side a cone rests on the rim of its foot and on its tip.
    const down = smooth(7, 7.85, spin)
    const yaw = ((id * 0.37) % 1) - 0.5
    const [x, yy, z] = axes.map(way => turn(turn(way, [0, 1, 0], yaw - heading), across, -spin - 0.21 * down)) as [Vec, Vec, Vec]
    return { id, at: place(road, s, u, y - 0.035 * down), x, y: yy, z }
  }

  // The first cone tells where the works begin. It may be knocked over later, but the board stays.
  let ride: string | undefined
  let site: { readonly sign: Placed; readonly barrier: Placed } | undefined
  function warn({ state }: Picture) {
    if (state.ride === ride) return
    ride = state.ride
    const first = state.props.filter(p => p.kind === "cone").sort((a, b) => a.s - b.s)[0]
    const beside = (s: number, u: number, skew: number): Placed => ({
      ...upright(place(road, s, u, course.profile(s, u)), road.at(s).heading + skew),
      id: 0
    })
    site = first && { sign: beside(first.s - 16, 4.75, -0.12), barrier: beside(first.s + 2.2, 4.4, 0.1) }
  }

  return {
    prepare: picture => {
      const { props } = picture.state
      warn(picture)
      const rocks = props.filter(p => p.kind === "stone")
      stones.forEach((shape, i) => shape.place(picture, rocks.filter(p => p.id % shapes === i).map(fallen)))
      cones.place(picture, props.filter(p => p.kind === "cone").map(standing))
      signs.place(picture, site ? [site.sign] : [])
      barriers.place(picture, site ? [site.barrier] : [])
    },
    cast: (pass, map) => {
      for (const { layer } of parts) layer.cast!(pass, map)
    },
    solid: pass => {
      for (const { layer } of parts) layer.solid!(pass)
    }
  }
}
