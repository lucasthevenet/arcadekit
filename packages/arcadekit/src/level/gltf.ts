import * as Schema from "effect/Schema"
import * as Mat4 from "../math/Mat4.js"
import * as Quat from "../math/Quat.js"
import * as Vec2 from "../math/Vec2.js"
import * as Vec3 from "../math/Vec3.js"
import { array, at, identity, integer, record, string, type ObjectData, type Output } from "./read.js"

const f = Schema.Finite
const vector = Schema.decodeUnknownSync(Schema.Tuple([f, f, f]))
const quaternion = Schema.decodeUnknownSync(Schema.Tuple([f, f, f, f]))
const matrix = Schema.decodeUnknownSync(Mat4.schema)
const validRotation = Schema.is(Quat.schema)

function local(node: ObjectData) {
  if (node.matrix !== undefined) {
    if (node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined) {
      throw new TypeError("A node cannot combine matrix and TRS")
    }
    const transform = matrix(node.matrix)
    if (!Mat4.isAffine(transform)) throw new TypeError("Expected an affine matrix")
    return transform
  }
  const [x, y, z, w] = quaternion(node.rotation ?? [0, 0, 0, 1])
  const rotation = { x, y, z, w }
  if (!validRotation(rotation)) throw new TypeError("Expected a unit quaternion")
  return Mat4.compose(Vec3.fromTuple(vector(node.translation ?? [0, 0, 0])),
    rotation, Vec3.fromTuple(vector(node.scale ?? [1, 1, 1])))
}

/** Only metadata in the selected scene participates. Never dereference resource URIs. */
export function gltf(source: ObjectData, out: Output) {
  if (record(source.asset, "asset").version !== "2.0") throw new TypeError("Expected glTF 2.0")
  const index = integer(source.scene ?? 0, "scene", 0)
  const scene = record(array(source.scenes, "scenes")[index], `scenes[${index}]`)
  const layer = string(scene.name ?? "", "scene.name", true)
  const nodes = array(source.nodes ?? [], "nodes")
  const seen = new Set<number>()
  const stack: { id: number; parent: Mat4.Mat4 }[] = []
  function push(children: unknown, parent: Mat4.Mat4) {
    const ids = array(children, "node indices")
    for (let i = ids.length - 1; i >= 0; i--) stack.push({ id: integer(ids[i], "node index", 0), parent })
  }
  push(scene.nodes ?? [], Mat4.identity)
  while (stack.length) {
    const { id, parent } = stack.pop()!
    at("gltf", `nodes[${id}]`, () => {
      if (seen.has(id)) throw new TypeError("Repeated node or cycle")
      seen.add(id)
      const node = record(nodes[id], "node")
      const transform = Mat4.multiply(parent, local(node))
      const extras = node.extras
      if (extras && typeof extras === "object" && "arcadekit" in extras) {
        const spawn = record(extras.arcadekit, "extras.arcadekit")
        out.spawns.push({
          id: identity(spawn.id ?? String(id), "id"), name: string(node.name ?? "", "name", true),
          layer, _tag: string(spawn.type, "type"), props: spawn.props ?? {}, transform, size: Vec2.zero, pivot: Vec2.zero
        })
      }
      push(node.children ?? [], transform)
    })
  }
}
