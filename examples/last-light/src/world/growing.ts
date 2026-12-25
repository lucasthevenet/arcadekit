import type { Base, Layer, Picture, SunMap } from "./layer.ts"
import { upload } from "./mesh.ts"
import { copyFloats, draw, drawRuns, join, patches, squareOf, type Crowd, type StillPipelines } from "./solid.ts"

/** The last share of the way to the next level of detail, in which leaves of both are drawn. */
const band = 0.12

/**
 * What grows on the land or lies on it. Each copy is drawn with the detail its own distance asks for, and leaves melt
 * from one level into the next. Whole squares that need the same level come straight from a buffer that never changes,
 * so only the copies in between are written anew for a picture.
 */
export function growing(
  { kit }: Base,
  pipelines: StillPipelines,
  { label, detail, copies, reach: { radius, bin = 24 }, leafy = false }: Crowd
): Layer {
  if (!copies.length) return {}
  // Row by row, so that most neighbours on the ground are neighbours in the buffer and one draw shows them.
  const { data, list } = patches(copies.toSorted((a, b) => squareOf(a, bin) - squareOf(b, bin)), radius, bin)
  const still = kit.vertices(label, data)
  const fresh = new Float32Array(data.length * 2)
  const single = kit.vertices(`${label} between`, fresh)
  const meshes = detail.map((level, i) => upload(kit, `${label} ${i}`, level.mesh))
  /** For each level the runs of whole squares, as pairs of first and count, and the single copies. */
  const runs = detail.map((): number[] => [])
  const alone = detail.map((): number[] => [])
  const shares = detail.map((): number[] => [])
  const starts = detail.map(() => 0)
  let picture: Picture | undefined

  const melt = (level: number) => (leafy ? detail[level]!.until * band : 0)

  function sort({ lens: { eye }, sees }: Picture) {
    for (const of of [runs, alone, shares]) for (const level of of) level.length = 0
    for (const { first, count, middle, reach } of list) {
      if (!sees(...middle, reach)) continue
      const away = Math.hypot(middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2])
      const level = detail.findIndex(({ until }) => away - reach < until)
      if (level < 0) continue
      if (away + reach < detail[level]!.until - melt(level)) {
        join(runs[level]!, first, count)
        continue
      }
      for (let i = first; i < first + count; i++) {
        const [x, y, z] = [data[i * copyFloats + 3]!, data[i * copyFloats + 7]!, data[i * copyFloats + 11]!]
        const own = Math.hypot(x - eye[0], y - eye[1], z - eye[2])
        let at = level
        while (at < detail.length && own >= detail[at]!.until) at++
        if (at === detail.length || !sees(x, y, z, radius)) continue
        const share = leafy ? Math.min(1, (detail[at]!.until - own) / melt(at)) : 1
        alone[at]!.push(i)
        shares[at]!.push(share < 1 ? share : 0)
        if (share < 1 && at + 1 < detail.length) {
          alone[at + 1]!.push(i)
          shares[at + 1]!.push(-share)
        }
      }
    }
    let used = 0
    alone.forEach((own, level) => {
      starts[level] = used
      own.forEach((i, k) => {
        fresh.set(data.subarray(i * copyFloats, (i + 1) * copyFloats), used * copyFloats)
        fresh[++used * copyFloats - 1] = shares[level]![k]!
      })
    })
    if (used) kit.write(single, fresh.subarray(0, used * copyFloats))
  }

  /** The shade of a plant needs no more leaves than the second level has. */
  const shadeLevel = (away: number) => {
    const level = detail.findIndex(({ until }) => away < until)
    return level < 0 ? detail.length - 1 : Math.min(detail.length - 1, Math.max(level, leafy ? 1 : 0))
  }

  return {
    prepare(next) {
      picture = next
      sort(next)
    },
    cast(pass, map: SunMap) {
      if (map === "body") return
      pass.setPipeline(pipelines.shade)
      pass.setVertexBuffer(1, still)
      const shown = detail.map((): number[] => [])
      for (const { first, count, middle, reach } of list) {
        if (map !== "still" && !picture!.casts(map, ...middle, reach)) continue
        const eye = map === "near" ? picture!.lens.eye : null
        const away = eye ? Math.hypot(middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2]) - reach : Infinity
        join(shown[shadeLevel(away)]!, first, count)
      }
      drawRuns(pass, meshes, shown)
    },
    solid(pass) {
      pass.setPipeline(pipelines.still)
      pass.setVertexBuffer(1, still)
      drawRuns(pass, meshes, runs)
      if (!alone.some(own => own.length)) return
      pass.setVertexBuffer(1, single)
      alone.forEach((own, level) => {
        if (own.length) draw(pass, meshes[level]!, starts[level]!, own.length)
      })
    }
  }
}
