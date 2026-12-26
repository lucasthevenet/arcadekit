import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import type { Camera, Look, Size, Sun, Three } from "./types.js"
import { three } from "./kinds.js"
import { type Store, usage } from "./memory.js"

type Vector = readonly [number, number, number]
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
function unit([x, y, z]: Vector): Vector {
  const long = Math.hypot(x, y, z)
  if (!(long > 0)) throw new RangeError("A sun shines from a direction, and this one is 0, 0, 0")
  return [x / long, y / long, z / long]
}

/**
 * The map of a sun covers a box of four times its reach along the light, so what stands far above still throws a shadow.
 * Its middle moves by whole pixels of the map, along the light too, so nothing changes until the place is a pixel further.
 */
function sunNumbers({ sun, around, reach }: Sun, [width, height]: Size) {
  const z = unit(three(sun)), x = unit(cross(Math.abs(z[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0], z)), y = cross(z, x)
  const near = 1 / reach, far = 1 / (reach * 4), place = three(around)
  const steps = (axis: Vector, pixels: number) => {
    const step = 2 * reach / pixels
    return Math.round(dot(place, axis) / step) * step
  }
  const right = steps(x, width), up = steps(y, height), along = steps(z, width)
  return [
    x[0] * near, y[0] * near, -z[0] * far, 0, x[1] * near, y[1] * near, -z[1] * far, 0, x[2] * near, y[2] * near, -z[2] * far, 0,
    -right * near, -up * near, along * far + 0.5, 1,
    ...([0, 1, 2] as const).map(i => x[i] * right + y[i] * up + z[i] * (along + 2 * reach)), 0, ...z, 1
  ]
}

const vector = (v: Three) => Vec3.make(...three(v))
/** Up, or what a camera that tips over to look straight down or up comes to have there. */
const upright = (at: Vec3.Vec3, to: Vec3.Vec3) => at.x !== to.x || at.z !== to.z ? Vec3.unitY : Vec3.make(0, 0, at.y > to.y ? -1 : 1)
function cameraNumbers({ eye, target, up, ...lens }: Camera, size: Size) {
  const at = vector(eye), to = vector(target)
  const { matrix } = Camera3D.make({ ...lens, viewport: Viewport.make(...size), eye: at, target: to, up: up ? vector(up) : upright(at, to) })
  return [...matrix, at.x, at.y, at.z]
}

/** An eye that is not there looks at a place where nothing is. */
const nowhere = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1e9, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1]

/** What a shader knows of an eye, see `lookIn`. */
function numbersOf(look: Look | null, size: Size) {
  const numbers = new Float32Array(28)
  if (!look) numbers.set(nowhere)
  else if ("sun" in look) numbers.set(sunNumbers(look, size))
  else numbers.set(cameraNumbers(look, size))
  numbers.set(size, 24)
  return numbers
}

/** The six sides of what a matrix shows, each with how far a point is inside of it. */
function planesOf(clip: Float32Array) {
  const row = (i: number) => [clip[i]!, clip[4 + i]!, clip[8 + i]!, clip[12 + i]!]
  const x = row(0), y = row(1), z = row(2), w = row(3)
  const sides = [[x, 1], [x, -1], [y, 1], [y, -1], [z, -1]] as const
  return new Float32Array([...sides.map(([from, sign]) => w.map((n, i) => n + sign * from[i]!)), z].flatMap(plane => {
    const long = Math.hypot(plane[0]!, plane[1]!, plane[2]!) || 1
    return plane.map(n => n / long)
  }))
}

/** Where an eye looks from and what it can see, as the page last gave it. */
export class View {
  changed = 0
  readonly buffer: GPUBuffer
  numbers = new Float32Array(28)
  planes = new Float32Array(24)
  size: Size = [1, 1]

  constructor(private readonly store: Store, name: string) {
    this.buffer = store.device.createBuffer({ label: `The eye ${JSON.stringify(name)}`, size: 112, usage: usage.settings })
  }
  look(look: Look | null, size: Size, now: number) {
    const next = numbersOf(look, size)
    if (next.every((n, i) => n === this.numbers[i])) return
    this.size = size
    this.numbers = next
    this.planes = planesOf(next)
    this.changed = now
    this.store.device.queue.writeBuffer(this.buffer, 0, next)
  }
  destroy() { this.buffer.destroy() }
}
