import type { Base, Layer, Picture, SunMap } from "./layer.ts"
import { upload, type Vec } from "./mesh.ts"
import { copyFloats, draw, write, type Copy, type Crowd, type StillPipelines } from "./solid.ts"

/** The last share of the way to the next level of detail, in which leaves of both are drawn. */
const band = 0.12

/** Copies that lie close together, and the ball around them. */
interface Patch {
  readonly first: number
  readonly count: number
  readonly middle: Vec
  readonly reach: number
}

function patches(copies: readonly Copy[], radius: number, side: number) {
  const squares = new Map<number, Copy[]>()
  // Squares follow each other from east to west and then from north to south, so neighbours are drawn in one go.
  for (const copy of copies) {
    const key = Math.floor(copy.at[2] / side) * 65536 + Math.floor(copy.at[0] / side)
    const list = squares.get(key)
    if (list) list.push(copy)
    else squares.set(key, [copy])
  }
  const data = new Float32Array(Math.max(1, copies.length) * copyFloats)
  let count = 0
  const list = [...squares].sort(([a], [b]) => a - b).map(([, list]): Patch => {
    const middle = [0, 1, 2].map(i => list.reduce((sum, copy) => sum + copy.at[i]!, 0) / list.length) as unknown as Vec
    const reach = Math.max(...list.map(({ at }) => Math.hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2])))
    const patch = { first: count, count: list.length, middle, reach: reach + radius }
    for (const copy of list) write(data, count++, copy)
    return patch
  })
  return { data, list }
}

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
  const { data, list } = patches(copies, radius, bin)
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
  function add(run: number[], first: number, count: number) {
    if (run.length && run.at(-2)! + run.at(-1)! === first) run[run.length - 1]! += count
    else run.push(first, count)
  }

  function sort({ lens: { eye }, sees }: Picture) {
    for (const of of [runs, alone, shares]) for (const level of of) level.length = 0
    for (const { first, count, middle, reach } of list) {
      if (!sees(...middle, reach)) continue
      const away = Math.hypot(middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2])
      const level = detail.findIndex(({ until }) => away - reach < until)
      if (level < 0) continue
      if (away + reach < detail[level]!.until - melt(level)) {
        add(runs[level]!, first, count)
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
      for (const { first, count, middle, reach } of list) {
        if (map !== "still" && !picture!.casts(map, ...middle, reach)) continue
        const eye = map === "near" ? picture!.lens.eye : null
        const away = eye ? Math.hypot(middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2]) - reach : Infinity
        draw(pass, meshes[shadeLevel(away)]!, first, count)
      }
    },
    solid(pass) {
      pass.setPipeline(pipelines.still)
      pass.setVertexBuffer(1, still)
      runs.forEach((run, level) => {
        for (let i = 0; i < run.length; i += 2) draw(pass, meshes[level]!, run[i]!, run[i + 1]!)
      })
      if (!alone.some(own => own.length)) return
      pass.setVertexBuffer(1, single)
      alone.forEach((own, level) => {
        if (own.length) draw(pass, meshes[level]!, starts[level]!, own.length)
      })
    }
  }
}
