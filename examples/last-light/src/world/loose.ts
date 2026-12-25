import type { Course } from "../road/courses.ts"
import { place, smooth } from "../road/road.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import { stone } from "./loose/stone.ts"
import { barrier, boards, cone, sign, worksAt } from "./loose/works.ts"
import { ease } from "./math.ts"
import { add, cross, scale, type Vec } from "./mesh.ts"
import type { PropState } from "./scene.ts"
import { moving, upright, type Copy, type SolidPipelines } from "./solid.ts"

type Placed = Copy & { readonly id: number }
const shapes = 4
const most = 40
/** The share of its size at which the rules let the middle of a stone rest. */
const ball = 0.88

/** Turn a vector around an axis of length one. */
function turn(v: Vec, axis: Vec, angle: number): Vec {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const along = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, along * (1 - c)))
}
type Frame = readonly [Vec, Vec, Vec]
const axes: Frame = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
/** A point of a mesh as its three axes carry it. */
const carry = ([x, y, z]: Frame, p: Vec): Vec => add(add(scale(x, p[0]), scale(y, p[1])), scale(z, p[2]))

/** Things that move when they are hit: fallen stones and cones, and the board that warns of the roadworks. */
export async function loose(base: Base, course: Course, solid: SolidPipelines): Promise<Layer> {
  const { road } = course
  const kinds = Array.from({ length: shapes }, (_, i) => stone(i + 1))
  const stones = kinds.map(({ mesh }, i) => moving(base, solid, `stone ${i}`, mesh, most, 0.7))
  const cones = moving(base, solid, "cone", cone(), most, 0.5)
  const signs = moving(base, solid, "sign", sign(), 1, 1.8)
  const barriers = moving(base, solid, "barrier", barrier(), 1, 1.3)
  const parts = [...stones, cones, signs, barriers]

  /** How far each stone has come down onto a flat side, 0 to 1, and its spin in the last picture. */
  const lying = new Map<number, { readonly share: number; readonly spin: number }>()
  function settle({ id, spin }: PropState, { dt, cut }: Picture) {
    const last = cut ? undefined : lying.get(id)
    const share = last ? ease(last.share, spin === last.spin ? 1 : 0, 7, dt) : 1
    lying.set(id, { share, spin })
    return share
  }

  function fallen(prop: PropState, picture: Picture): Placed {
    const { id, s, u, y, spin, size } = prop
    const { heading } = road.at(s)
    const { corners, flats } = kinds[id % shapes]!
    // A stone comes down the hill, across the road, so it turns about the way the road runs.
    const axis: Vec = [Math.sin(heading + (id % 3) * 0.35), 0, -Math.cos(heading + (id % 3) * 0.35)]
    const rolled = axes.map(way => turn(turn(way, [0.6, 0.64, 0.48], id * 2.4), axis, -spin)) as unknown as Frame
    // Once it stops it tips onto the flat side that already looks down the most.
    const under = flats.map(n => carry(rolled, n)).reduce((a, b) => (b[1] < a[1] ? b : a))
    const hinge = cross(under, [0, -1, 0])
    const far = Math.hypot(...hinge)
    const tip = Math.atan2(far, -under[1]) * settle(prop, picture)
    const frame = rolled.map(way => scale(far > 1e-4 ? turn(way, scale(hinge, 1 / far), tip) : way, size)) as unknown as Frame
    // To the rules it is a ball. Here it stands on whatever is lowest right now, and so it hobbles as it rolls.
    const low = Math.min(...corners.map(p => carry(frame, p)[1]))
    const shade = 0.82 + 0.36 * ((id * 0.618) % 1)
    const [x, up, z] = frame
    return { id, at: place(road, s, u, y - ball * size - low), x, y: up, z, tint: [shade, shade * 0.98, shade * 0.95] }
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
    const first = worksAt(state.props)
    const beside = (first: number, board: "sign" | "barrier", skew: number): Placed => {
      const [s, u] = [first + boards[board].s, boards[board].u]
      return { ...upright(place(road, s, u, course.profile(s, u)), road.at(s).heading + skew), id: 0 }
    }
    site = first === undefined ? undefined : { sign: beside(first, "sign", -0.12), barrier: beside(first, "barrier", 0.1) }
  }

  return {
    prepare: picture => {
      const { props } = picture.state
      warn(picture)
      const rocks = props.filter(p => p.kind === "stone")
      stones.forEach((shape, i) => shape.place(picture, rocks.filter(p => p.id % shapes === i).map(p => fallen(p, picture))))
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
