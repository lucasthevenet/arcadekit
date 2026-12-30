import { sinCos } from "../math/angles.js"
import type { Vec2 } from "../math/Vec2.js"
import * as Pool from "./pool.js"

export interface Config extends Pool.Config {
  /** The middle of the directions particles go into, in radians. */
  readonly direction?: number
  /** How far apart those directions are, in radians. They go all around unless this says otherwise. */
  readonly spread?: number
  /** Added to the velocity each tick. */
  readonly gravity?: Vec2
}
/** Where particles are born. An `angle` turns the direction they go into. */
export interface At extends Vec2 {
  readonly angle?: number
}
export interface Quad {
  x: number; y: number; width: number; height: number; rotation: number; tint: number; alpha: number
}
interface Sprite {
  x: number; y: number; scaleX: number; scaleY: number; anchorX: number; anchorY: number
  rotation: number; tint: number; alpha: number
}

/** Dense fixed-capacity view state. Dropped emissions never replace live particles. */
export function make(config: Config) {
  const { direction = 0, spread = 2 * Math.PI, gravity = { x: 0, y: 0 } } = config
  if (![direction, spread].every(Number.isFinite) || spread < 0) throw new RangeError("Invalid particle configuration")
  const pool = Pool.pool<At>(config, [gravity.x, gravity.y], ({ x, y }) => [x, y], ({ angle: turned = 0 }) => (random, way) => {
    const angle = direction + turned + spread * (random() - .5), [s, c] = sinCos(angle)
    way[0] = c
    way[1] = s
    return angle
  }, 1)
  const look: Pool.Look = { size: 0, rotation: 0, tint: 0, alpha: 0 }
  const [x, y] = pool.place as [Float64Array, Float64Array], [vx, vy] = pool.velocity as [Float64Array, Float64Array]
  /** Write one particle. `alpha` is how far the display is from the last tick to this one. */
  function write(out: Quad, index: number, alpha = 1) {
    const left = pool.look(look, index, alpha)
    out.width = out.height = look.size
    out.x = x[index]! - vx[index]! * left - look.size * .5
    out.y = y[index]! - vy[index]! * left - look.size * .5
    out.rotation = look.rotation
    out.alpha = look.alpha
    out.tint = look.tint
  }
  const row: Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, alpha: 0, tint: 0 }
  function sprite(width: number, height: number) {
    if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new RangeError("Invalid texture size")
    return (out: Sprite, i: number) => {
      write(row, i)
      out.x = row.x + row.width * .5
      out.y = row.y + row.height * .5
      out.anchorX = out.anchorY = .5
      out.scaleX = row.width / width
      out.scaleY = row.height / height
      out.rotation = row.rotation
      out.tint = row.tint
      out.alpha = row.alpha
    }
  }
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
    /** A circle around all there are, in the last tick and in this one. Nothing, while there are none. */
    extent: pool.extent,
    /** How far one of them can get from where it is born. */
    far: pool.far,
    write, sprite,
    reset: pool.reset
  }
}
export type Emitter = ReturnType<typeof make>
