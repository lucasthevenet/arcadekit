import * as Base64 from "effect/encoding/Base64"
import * as Result from "effect/Result"

/** The numbers of a mesh as text, so that a checkpoint stays a plain value and holds exactly what the solver gets. */
export interface Packed {
  readonly vertices: string
  readonly triangles: string
}
interface Numbers {
  readonly vertices: Float32Array<ArrayBuffer>
  readonly triangles: Uint32Array<ArrayBuffer>
}

const text = (numbers: Float32Array | Uint32Array) => Base64.encode(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength))
/** The bytes of a text of triples of 32 bits, in a buffer of their own. */
function bytes(text: string) {
  const found = Result.getOrUndefined(Base64.decode(text))
  return found && found.byteLength > 0 && found.byteLength % 12 === 0 ? found.slice().buffer : undefined
}

export function pack(vertices: ArrayLike<number>, triangles: ArrayLike<number>): Packed {
  if (!vertices.length || vertices.length % 3) throw new TypeError(`A mesh has three numbers for each vertex, and this one has ${vertices.length} in all`)
  if (!triangles.length || triangles.length % 3) throw new TypeError(`A mesh has three indices for each triangle, and this one has ${triangles.length} in all`)
  const indices = Uint32Array.from(triangles)
  const wrong = indices.findIndex((index, i) => index !== triangles[i])
  if (wrong >= 0) throw new TypeError(`Triangle ${Math.floor(wrong / 3)} of the mesh names vertex ${triangles[wrong]}, which is no index`)
  return { vertices: text(Float32Array.from(vertices)), triangles: text(indices) }
}

/** The numbers, or what is wrong with them. An index without a vertex would trap the solver, and every world in it. */
export function unpack(mesh: Packed): Numbers | string {
  const xyz = bytes(mesh.vertices), indices = bytes(mesh.triangles)
  if (!xyz) return "The vertices of the mesh are not the text of three numbers each. Make it with Shape.mesh"
  if (!indices) return "The triangles of the mesh are not the text of three indices each. Make it with Shape.mesh"
  const vertices = new Float32Array(xyz), triangles = new Uint32Array(indices), count = vertices.length / 3
  const lost = vertices.findIndex(n => !Number.isFinite(n)), wrong = triangles.findIndex(index => index >= count)
  if (lost >= 0) return `Vertex ${Math.floor(lost / 3)} of the mesh is not finite in 32 bits`
  if (wrong >= 0) return `Triangle ${Math.floor(wrong / 3)} of the mesh names vertex ${triangles[wrong]}, and there are ${count}`
  return { vertices, triangles }
}
