import type * as Vec3 from "../../math/Vec3.js"

/** The first word of a mesh. Another kind of geometry begins with another one, so no two kinds share a name. */
const kind = 1
/** The kind, and how many numbers its vertices have. Those come next, and then the triangles. */
const head = 2

type Words = Uint32Array<ArrayBuffer>

/** The numbers of a mesh in one array, exactly as the solver gets them. */
export function pack(vertices: ArrayLike<number>, triangles: ArrayLike<number>): Words {
  if (!vertices.length || vertices.length % 3) throw new TypeError(`A mesh has three numbers for each vertex, and this one has ${vertices.length} in all`)
  if (!triangles.length || triangles.length % 3) throw new TypeError(`A mesh has three indices for each triangle, and this one has ${triangles.length} in all`)
  const words = new Uint32Array(head + vertices.length + triangles.length)
  words.set([kind, vertices.length])
  const numbers = unpack(words)
  numbers.vertices.set(vertices)
  numbers.triangles.set(triangles)
  const wrong = numbers.triangles.findIndex((index, i) => index !== triangles[i])
  if (wrong >= 0) throw new TypeError(`Triangle ${Math.floor(wrong / 3)} of the mesh names vertex ${triangles[wrong]}, which is no index`)
  const fault = faultOf(words)
  if (fault !== undefined) throw new TypeError(fault)
  return words
}

/** The numbers in the array, without a copy. */
export function unpack({ buffer, 1: count = 0, length }: Words) {
  return { vertices: new Float32Array(buffer, head * 4, count), triangles: new Uint32Array(buffer, (head + count) * 4, length - head - count) }
}

/** What is wrong with an array. An index without a vertex would trap the solver, and every world in it. */
export function faultOf(words: Words): string | undefined {
  const [found, size = 0] = words, rest = words.length - head - size
  if (found !== kind || size === 0 || size % 3 || rest <= 0 || rest % 3) return "These are not the numbers of a mesh"
  const { vertices, triangles } = unpack(words), count = size / 3
  const lost = vertices.findIndex(n => !Number.isFinite(n)), wrong = triangles.findIndex(index => index >= count)
  if (lost >= 0) return `Vertex ${Math.floor(lost / 3)} of the mesh is not finite in 32 bits`
  if (wrong >= 0) return `Triangle ${Math.floor(wrong / 3)} of the mesh names vertex ${triangles[wrong]}, and there are ${count}`
  return undefined
}

/** The corners of the smallest box around the vertices. */
export function boxOf(words: Words): { readonly min: Vec3.Vec3; readonly max: Vec3.Vec3 } {
  const { vertices } = unpack(words), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  vertices.forEach((n, i) => {
    min[i % 3] = Math.min(min[i % 3]!, n)
    max[i % 3] = Math.max(max[i % 3]!, n)
  })
  // JSON has no -0, and a sum has none either.
  const corner = ([x, y, z]: readonly number[]) => ({ x: x! + 0, y: y! + 0, z: z! + 0 })
  return { min: corner(min), max: corner(max) }
}
