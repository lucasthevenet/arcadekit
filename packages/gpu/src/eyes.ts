import * as Option from "effect/Option"
import { Mat4, Vec3 } from "arcadekit/math"
import type { Camera, Look, Size, Sun, Three } from "./types.js"
import { cast } from "./declare.js"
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
 * Every eye has depth 1 where it begins to see and 0 where it ends, a sun too, because what is given for one eye can be a sun
 * now and a camera later. A float is finest near 0, and there lies all that is far away.
 */
const reversed = Mat4.make(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 1, 1)
/**
 * How much nearer one step of `above` is, on top of what `device.ts` does for things that are seen from the side. It wins over
 * places that are rounded. With perspective it is a share of how far away something is, and without a share of how far an eye
 * sees. `depthBias` cannot do it: a card may take it from where the near plane cuts a triangle, and there it is far too large.
 */
const lifts = { perspective: 2 ** -14, orthographic: 2 ** -20 }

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
    x[0] * near, y[0] * near, z[0] * far, 0, x[1] * near, y[1] * near, z[1] * far, 0, x[2] * near, y[2] * near, z[2] * far, 0,
    -right * near, -up * near, 0.5 - along * far, 1,
    ...([0, 1, 2] as const).map(i => x[i] * right + y[i] * up + z[i] * (along + 2 * reach)), lifts.orthographic, ...z, 1
  ]
}

const vector = (v: Three) => Vec3.make(...three(v))
/** Up, or what a camera that tips over to look straight down or up comes to have there. */
const upright = (at: Vec3.Vec3, to: Vec3.Vec3) => at.x !== to.x || at.z !== to.z ? Vec3.unitY : Vec3.make(0, 0, at.y > to.y ? -1 : 1)
function cameraNumbers({ eye, target, up, near, far, projection }: Camera, [width, height]: Size) {
  const at = vector(eye), to = vector(target), aspect = width / height
  const lens = projection.kind === "perspective"
    ? Mat4.perspective(projection.fov, aspect, near, far) : Mat4.orthographic(projection.height, aspect, near, far)
  const lift = projection.kind === "perspective" ? lifts.perspective * near * far / (far - near) : lifts.orthographic
  const clip = Mat4.multiply(Mat4.multiply(reversed, lens), Mat4.lookAt(at, to, up ? vector(up) : upright(at, to)))
  return [...clip, at.x, at.y, at.z, lift]
}

/** An eye that is not there looks at a place where nothing is. */
const nowhere = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1e9, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1]

/** How many numbers a shader knows of an eye, see `lookIn`, before the ones that say how far its image is shifted. */
const known = 26
function numbersOf(look: Look | null, size: Size) {
  const numbers = new Float32Array(28)
  if (!look) numbers.set(nowhere)
  else if ("sun" in look) numbers.set(sunNumbers(look, size))
  else numbers.set(cameraNumbers(look, size))
  numbers.set(size, 24)
  return numbers
}

/** The six sides of what a matrix shows, each with how far a point is inside of it. The first is where it begins to see. */
function planesOf(clip: Float32Array) {
  const row = (i: number) => [clip[i]!, clip[4 + i]!, clip[8 + i]!, clip[12 + i]!]
  const x = row(0), y = row(1), z = row(2), w = row(3)
  const sides = [[z, -1], [x, 1], [x, -1], [y, 1], [y, -1]] as const
  return new Float32Array([...sides.map(([from, sign]) => w.map((n, i) => n + sign * from[i]!)), z].flatMap(plane => {
    const long = Math.hypot(plane[0]!, plane[1]!, plane[2]!) || 1
    return plane.map(n => n / long)
  }))
}

const clipOf = (numbers: Float32Array) => cast<Mat4.Mat4>(Array.from(numbers.subarray(0, 16)))
const differs = (a: Float32Array, b: Float32Array, count = a.length) => {
  for (let i = 0; i < count; i++) if (a[i] !== b[i]) return true
  return false
}
/**
 * What `backIn` declares. It comes from the rounded numbers that the card paints with, so it finds things where that has put
 * them. The first part leads from a place in the lens to the way there from the eye.
 *
 * The second one leads from a place in the lens to where something endlessly far away that is seen there was in the last
 * picture. Without a perspective nothing there is endlessly far away, so it is what lies at the far end of what the eye can see.
 */
function backOf(now: Float32Array, was: Float32Array) {
  const [x, y, z] = now.subarray(16, 19), around = Mat4.translation(Vec3.make(x!, y!, z!))
  const way = Option.getOrThrow(Mat4.inverse(Mat4.multiply(clipOf(now), around))), back = new Float32Array(28)
  back.set(way)
  // Whatever stands still has to have moved by exactly 0.
  const sky = differs(now, was, 16) ? Mat4.multiply(Mat4.multiply(clipOf(was), around), way) : Mat4.identity
  // All that is equally far away has the same depth, so two columns become one.
  const flat = !now[3] && !now[7] && !now[11], depth = flat ? 0 : -way[15]! / way[11]!
  for (const [i, row] of [0, 1, 3].entries()) {
    back[16 + i] = sky[row]!
    back[20 + i] = sky[4 + row]!
    back[24 + i] = sky === Mat4.identity ? Number(row === 3) : sky[8 + row]! * depth + sky[12 + row]!
  }
  return back
}

/** The numbers of Halton, which lie evenly between 0 and 1 however many there are. */
function spread(i: number, base: number) {
  let sum = 0
  for (let part = 1 / base; i > 0; i = Math.floor(i / base), part /= base) sum += i % base * part
  return sum
}
/** How many pictures it takes until the places inside of a pixel begin again. */
const places = 16

/** Where an eye looks from and what it can see, as the page last gave it. */
export class View {
  /** The picture in which it last changed, and the one in which either it or what it was in the picture before did. */
  changed = 0
  either = 0
  /** The one in which it last changed or was shifted. */
  shifted = 0
  /** Whether its image is shifted in every picture. */
  shifts = false
  numbers = new Float32Array(28)
  planes = new Float32Array(24)
  size: Size = [1, 1]
  private was = new Float32Array(28)
  private keeps = false
  private there = false
  private held: GPUBuffer | undefined
  private way: GPUBuffer | undefined

  constructor(private readonly store: Store, private readonly name: string) {}

  /** Before the first picture: somebody reads what it was in the last one. */
  keep() { this.keeps = true }
  get buffer() { return this.held ??= this.make(this.keeps ? 224 : 112) }
  /** Before the first picture: somebody reads what leads back from its image. */
  get back() { return this.way ??= this.make(112) }
  private make(size: number) {
    return this.store.device.createBuffer({ label: `The eye ${JSON.stringify(this.name)}`, size, usage: usage.settings })
  }

  look(look: Look | null, size: Size, now: number) {
    const { queue } = this.store.device, before = this.numbers, next = numbersOf(look, size), other = differs(next, before, known)
    // An eye that was not there in the last picture has not moved.
    const was = look && this.there ? before : next, late = this.keeps && differs(was, this.was, known)
    this.there = look !== null
    if (look && this.shifts) next.set([2, 3].map((base, i) => (spread(now % places + 1, base) - 0.5) / size[i]!), known)
    if (differs(next, before)) {
      this.numbers = next
      this.shifted = now
      queue.writeBuffer(this.buffer, 0, next)
    }
    if (late) {
      this.was = was
      queue.writeBuffer(this.buffer, 112, was)
    }
    if (other) {
      this.size = size
      this.planes = planesOf(next)
      this.changed = now
    }
    if (!other && !late) return
    this.either = now
    if (this.way) queue.writeBuffer(this.way, 0, backOf(next, this.keeps ? was : next))
  }
  destroy() {
    this.held?.destroy()
    this.way?.destroy()
  }
}
