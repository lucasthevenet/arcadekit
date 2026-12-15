import * as Mat4 from "../math/Mat4.js"
import * as Quat from "../math/Quat.js"
import * as Scalar from "../math/Scalar.js"
import * as Vec2 from "../math/Vec2.js"
import * as Vec3 from "../math/Vec3.js"
import { array, at, cells, fields, integer, number, record, string, type ObjectData, type Output } from "./read.js"

export function tiled(map: ObjectData, out: Output) {
  if (map.orientation !== "orthogonal") throw new TypeError("Expected an orthogonal Tiled map")
  const cellWidth = integer(map.tilewidth, "tilewidth", 1), cellHeight = integer(map.tileheight, "tileheight", 1)
  function layers(input: unknown, prefix: string, x: number, y: number) {
    for (const [i, raw] of array(input, "layers").entries()) at("tiled", `${prefix}layers[${i}]`, () => {
      const layer = record(raw, "layer")
      const name = prefix + string(layer.name, "name")
      const left = x + number(layer.offsetx ?? 0, "offsetx") + integer(layer.x ?? 0, "x") * cellWidth
      const top = y + number(layer.offsety ?? 0, "offsety") + integer(layer.y ?? 0, "y") * cellHeight
      switch (layer.type) {
        case "group": return layers(layer.layers, name + "/", left, top)
        case "imagelayer": return
        case "tilelayer": {
          if (layer.compression || (layer.encoding !== undefined && layer.encoding !== "csv")) {
            throw new TypeError("Export tiles as uncompressed JSON arrays")
          }
          const chunks = layer.chunks === undefined ? [layer] : array(layer.chunks, "chunks")
          for (const chunk of chunks) {
            const block = record(chunk, "chunk")
            const width = integer(block.width, "width", 1), height = integer(block.height, "height", 1)
            const col = block === layer ? 0 : integer(block.x, "chunk.x")
            const row = block === layer ? 0 : integer(block.y, "chunk.y")
            const origin = Vec2.make(left + col * cellWidth, top + row * cellHeight)
            out.grids.push({ layer: name, origin, cellWidth, cellHeight, width, height, data: cells(block.data, width, height) })
          }
          return
        }
        case "objectgroup":
          for (const [j, item] of array(layer.objects, "objects").entries()) at("tiled", `${name}.objects[${j}]`, () => {
            const object = record(item, "object")
            if (object.template !== undefined) throw new TypeError("Embed object templates before importing")
            const tag = string(object.class ?? "", "class", true) || string(object.type ?? "", "type", true)
            if (!tag) return
            const position = Vec3.make(left + number(object.x, "x"), top + number(object.y, "y"), 0)
            const rotation = Quat.fromAxisAngle(Vec3.unitZ, Scalar.radians(number(object.rotation ?? 0, "rotation")))
            out.spawns.push({
              _tag: tag, id: String(integer(object.id, "id", 1)), name: string(object.name ?? "", "name", true), layer: name,
              transform: Mat4.compose(position, rotation),
              size: Vec2.make(number(object.width ?? 0, "width"), number(object.height ?? 0, "height")),
              pivot: object.gid === undefined ? Vec2.zero : Vec2.unitY,
              props: fields(object.properties ?? [], "name", "value")
            })
          })
          return
        default: throw new TypeError(`Unknown layer type ${layer.type}`)
      }
    })
  }
  layers(map.layers, "", 0, 0)
}
