import * as Mat4 from "../math/Mat4.js"
import * as Vec2 from "../math/Vec2.js"
import * as Vec3 from "../math/Vec3.js"
import { array, at, cells, fields, identity, integer, record, string, vector, type ObjectData, type Output } from "./read.js"

export function ldtk(source: ObjectData, out: Output) {
  if (Array.isArray(source.worlds) && source.worlds.length) throw new TypeError("Pass one LDtk world at a time")
  const levels = "layerInstances" in source ? [source] : array(source.levels, "levels")
  let dx = 0, dy = 0
  for (const [i, data] of levels.entries()) at("ldtk", `levels[${i}]`, () => {
    const level = record(data, "level")
    if (level.layerInstances === null) throw new TypeError("Load the separate .ldtkl file before importing")
    const horizontal = source.worldLayout === "LinearHorizontal", vertical = source.worldLayout === "LinearVertical"
    const x = horizontal || vertical ? dx : integer(level.worldX ?? 0, "worldX")
    const y = horizontal || vertical ? dy : integer(level.worldY ?? 0, "worldY")
    if (horizontal) dx += integer(level.pxWid, "pxWid", 1)
    if (vertical) dy += integer(level.pxHei, "pxHei", 1)
    for (const [j, entry] of array(level.layerInstances, "layerInstances").entries()) at("ldtk", `levels[${i}].layerInstances[${j}]`, () => {
      const layer = record(entry, "layer")
      const name = string(layer.__identifier, "__identifier")
      const origin = Vec2.make(x + integer(layer.__pxTotalOffsetX ?? 0, "__pxTotalOffsetX"),
        y + integer(layer.__pxTotalOffsetY ?? 0, "__pxTotalOffsetY"))
      if (layer.__type === "IntGrid") {
        const width = integer(layer.__cWid, "__cWid", 1), height = integer(layer.__cHei, "__cHei", 1)
        const size = integer(layer.__gridSize, "__gridSize", 1)
        out.grids.push({
          layer: name, origin, width, height, cellWidth: size, cellHeight: size, data: cells(layer.intGridCsv, width, height)
        })
      }
      if (layer.__type !== "Entities") return
      for (const [k, raw] of array(layer.entityInstances, "entityInstances").entries()) at("ldtk", `levels[${i}].${name}.entityInstances[${k}]`, () => {
        const entity = record(raw, "entity")
        const pos = Vec2.add(origin, vector(entity.px, "px"))
        const tag = string(entity.__identifier, "__identifier")
        out.spawns.push({
          id: identity(entity.iid, "iid"), name: tag, _tag: tag, layer: name,
          transform: Mat4.translation(Vec3.make(pos.x, pos.y, 0)),
          size: Vec2.make(integer(entity.width, "width", 0), integer(entity.height, "height", 0)),
          pivot: vector(entity.__pivot ?? [0, 0], "__pivot"),
          props: fields(entity.fieldInstances ?? [], "__identifier", "__value")
        })
      })
    })
  })
}
