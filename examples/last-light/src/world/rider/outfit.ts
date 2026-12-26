import type { Turn } from "./turn.ts"

/** One rider at rest, with everything on, as tools/rider/make.py wrote it down. */
export interface Outfit {
  readonly points: number
  /** The first points are cloth: their folds change with the pose, and their normals come from the faces around them. */
  readonly cloth: number
  readonly places: Float32Array
  /** What each point is made of, by the numbers of rider.wgsl. */
  readonly stuff: Uint8Array
  /** Four bones for each point, the one with the greatest share first, and their shares of 255. */
  readonly owners: Uint8Array
  readonly shares: Uint8Array
  /** Three bytes for each point of cloth: two parts of the pose (4 bits each), the share of the second, and how loose it is. */
  readonly zones: Uint8Array
  /** How far each point of cloth lies from its resting place in each pose: x, y and z in 11, 11 and 10 bits, z in double steps. */
  readonly folds: Uint32Array
  /** Metres in one step of a fold. */
  readonly step: number
  readonly poses: readonly { readonly name: string; readonly turns: readonly Turn[] }[]
  /** Triangles for a rider close by, and fewer of them over some of the same points. */
  readonly near: Uint32Array
  readonly far: Uint32Array
}

const magic = 0x4c4c5244
const version = 2

interface Head {
  readonly points: number
  readonly faces: number
  readonly far: number
  readonly cloth: number
  readonly bones: number
  readonly fine: number
  readonly fold: number
  readonly parts: readonly { readonly stuff: number; readonly points: number }[]
  readonly poses: readonly { readonly name: string; readonly turns: readonly number[] }[]
  readonly streams: readonly (readonly [name: string, bytes: number])[]
}

async function unzip(packed: Uint8Array<ArrayBuffer>) {
  const plain = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))
  return new Uint8Array(await new Response(plain).arrayBuffer())
}

/** Small whole numbers of either sign: all their low bytes, then all their high ones. */
function numbers(bytes: Uint8Array) {
  const count = bytes.length / 2
  return Int32Array.from({ length: count }, (_, i) => {
    const n = bytes[i]! | (bytes[count + i]! << 8)
    return n & 1 ? -(n + 1) / 2 : n / 2
  })
}

/** Corners are told by how far they lie behind the newest point. */
function corners(steps: Int32Array) {
  let newest = 0
  return Uint32Array.from(steps, step => (step === 0 ? newest++ : newest - step))
}

function running(steps: Int32Array) {
  let sum = 0
  return Uint32Array.from(steps, step => (sum += step))
}

/** `width` columns that were written one after the other, each as steps from one row to the next. */
function columns(steps: Int32Array, width: number) {
  const rows = steps.length / width
  const out = new Uint8Array(steps.length)
  for (let c = 0; c < width; c++) {
    let sum = 0
    for (let r = 0; r < rows; r++) out[r * width + c] = sum += steps[c * rows + r]!
  }
  return out
}

/** For every point, the neighbours that come before it. */
function earlier(points: number, faces: Uint32Array) {
  const near = Array.from({ length: points }, () => new Set<number>())
  for (let i = 0; i < faces.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [faces[i + k]!, faces[i + ((k + 1) % 3)]!]
      near[Math.max(a, b)]!.add(Math.min(a, b))
    }
  }
  const starts = new Uint32Array(points + 1)
  near.forEach((set, v) => { starts[v + 1] = starts[v]! + set.size })
  return { starts, others: Uint32Array.from(near.flatMap(set => [...set])) }
}

/** Places were written as what the mean of the earlier neighbours does not tell. */
function whole(rest: Int32Array, { starts, others }: ReturnType<typeof earlier>) {
  const count = rest.length / 3
  const out = new Int32Array(rest.length)
  for (let v = 0; v < count; v++) {
    const [first, last] = [starts[v]!, starts[v + 1]!]
    for (let axis = 0; axis < 3; axis++) {
      let sum = 0
      for (let i = first; i < last; i++) sum += out[others[i]! * 3 + axis]!
      out[v * 3 + axis] = rest[axis * count + v]! + (last > first ? Math.floor(sum / (last - first) + 0.5) : 0)
    }
  }
  return out
}

/** Open the file that tools/rider/pack.py wrote. */
export async function open(data: ArrayBuffer): Promise<Outfit> {
  const [mark, made, start, size] = new Uint32Array(data, 0, 4) as unknown as [number, number, number, number]
  if (mark !== magic) throw new Error("This is not a file of riders")
  if (made !== version) throw new Error(`The riders are of version ${made}, and this game reads version ${version}`)
  const bytes = await unzip(new Uint8Array(data, 16, size))
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, start))) as Head
  let at = start
  const streams = Object.fromEntries(
    head.streams.map(([name, length]) => [name, bytes.subarray(at, (at += length))])
  ) as Record<"faces" | "far" | "places" | "owners" | "shares" | "zones" | "folds", Uint8Array>

  const { points, cloth } = head
  const near = corners(numbers(streams.faces))
  const before = earlier(points, near)
  const count = head.poses.length
  const folds = new Uint32Array(cloth * count)
  const length = cloth * 6
  for (let pose = 0; pose < count; pose++) {
    const steps = whole(numbers(streams.folds.subarray(pose * length, (pose + 1) * length)), before)
    for (let v = 0; v < cloth; v++) {
      const [x, y, z] = [steps[v * 3]!, steps[v * 3 + 1]!, steps[v * 3 + 2]!]
      folds[v * count + pose] = (x & 2047) | ((y & 2047) << 11) | (z << 22)
    }
  }
  const stuff = new Uint8Array(points)
  head.parts.reduce((first, part) => {
    stuff.fill(part.stuff, first, first + part.points)
    return first + part.points
  }, 0)
  return {
    points,
    cloth,
    places: Float32Array.from(whole(numbers(streams.places), before), step => step * head.fine),
    stuff,
    owners: columns(numbers(streams.owners), 4),
    shares: columns(numbers(streams.shares), 4),
    zones: columns(numbers(streams.zones), 3),
    folds,
    step: head.fold,
    poses: head.poses.map(({ name, turns }) => ({
      name,
      turns: Array.from({ length: head.bones }, (_, i) => turns.slice(i * 4, i * 4 + 4) as unknown as Turn)
    })),
    near,
    far: running(numbers(streams.far))
  }
}
