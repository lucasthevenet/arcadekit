import { sinCos } from "../math/angles.js"
import * as Quat from "../math/Quat.js"
import * as Vec3 from "../math/Vec3.js"
import * as Pool from "./pool.js"

export interface Config extends Pool.Config {
  /** The middle of the directions particles go into. It is up unless this says otherwise. */
  readonly direction?: Vec3.Vec3
  /** The angle of the cone those directions fill, in radians. They go all around unless this says otherwise. */
  readonly spread?: number
  /** Added to the velocity each tick. */
  readonly gravity?: Vec3.Vec3
}
/** Where particles are born. A `rotation` turns the direction they go into. */
export interface At extends Vec3.Vec3 {
  readonly rotation?: Quat.Quat
}
/** A square around a point that faces whoever looks at it, turned by `rotation` radians there. */
export interface Billboard extends Pool.Look {
  x: number
  y: number
  z: number
}

/** Dense fixed-capacity view state in space. Dropped emissions never replace live particles. */
export function make(config: Config) {
  const { direction = Vec3.unitY, spread = 2 * Math.PI, gravity = Vec3.zero } = config
  if (!(spread >= 0 && spread <= 2 * Math.PI)) throw new RangeError("Invalid particle configuration")
  const ahead = Vec3.normalize(direction), edge = 1 - sinCos(spread / 2)[1]
  if (ahead === Vec3.zero) throw new RangeError("Expected a direction")
  const pool = Pool.pool<At>(config, [gravity.x, gravity.y, gravity.z], ({ x, y, z }) => [x, y, z], ({ rotation }) => {
    const axis = rotation ? Quat.rotate(rotation, ahead) : ahead
    // Two directions beside it, whichever way it points.
    const side = Vec3.normalize(Vec3.cross(axis, Math.abs(axis.y) < .9 ? Vec3.unitY : Vec3.unitX)), other = Vec3.cross(axis, side)
    return (random, way) => {
      // Equal parts of a sphere lie between equal steps of the cosine.
      const cos = 1 - random() * edge, sin = Math.sqrt(Math.max(0, 1 - cos * cos)), [s, c] = sinCos(2 * Math.PI * random())
      way[0] = axis.x * cos + (side.x * c + other.x * s) * sin
      way[1] = axis.y * cos + (side.y * c + other.y * s) * sin
      way[2] = axis.z * cos + (side.z * c + other.z * s) * sin
      return 2 * Math.PI * random()
    }
  }, 3)
  const [x, y, z] = pool.place as [Float64Array, Float64Array, Float64Array]
  const [vx, vy, vz] = pool.velocity as [Float64Array, Float64Array, Float64Array]
  return {
    get count() { return pool.count },
    get dropped() { return pool.dropped },
    burst: pool.burst,
    /** A number that a particle keeps for as long as it lives, and that no other one ever has. Its index can change. */
    id: pool.id,
    /** Take one step on. With a place, `rate` particles are born there. `by` is how many ticks the step stands for. */
    step: pool.step,
    /** Take a step without a look at any particle. `at` is asked for the place when some are born. */
    rest: pool.rest,
    /** Go on to now after a rest, with the same particles in another order. Before that, what is asked here is what was there at its begin. */
    wake: pool.wake,
    /** How many ticks it has rested. */
    get slept() { return pool.slept },
    /** Whether this is so for the space of a radius around a place where some were born during the rest. */
    owes: pool.owes,
    /** A ball around all there are, in the last tick and in this one. Nothing, while there are none. */
    extent: pool.extent,
    /** How far one of them can get from where it is born. */
    far: pool.far,
    /** Write one particle. `alpha` is how far the display is from the last tick to this one. */
    write(out: Billboard, index: number, alpha = 1) {
      const left = pool.look(out, index, alpha)
      out.x = x[index]! - vx[index]! * left
      out.y = y[index]! - vy[index]! * left
      out.z = z[index]! - vz[index]! * left
    },
    reset: pool.reset
  }
}
export type Emitter = ReturnType<typeof make>
