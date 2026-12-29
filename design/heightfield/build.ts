// Time to make a ground, in Jolt and in JavaScript.
import { Shape } from "arcadekit/physics/3d"
import { native as load } from "../../packages/jolt/dist/3d/internal/native.js"
import { build } from "../../packages/jolt/dist/3d/internal/shapes.js"
import { field, sides, stats, time } from "./shared.ts"

const native = await load(), table: Record<string, unknown> = {}
for (const n of [64, 128, 256, 512]) {
  const ground = field(n), shapes = sides.map(([side, as]) => ({ side, shape: as(ground), took: [] as number[] }))
  for (let i = 0; i < (n > 256 ? 5 : 15); i++) for (const { shape, took } of shapes) took.push(time(() => native.unshape(build(native, shape))))
  const make = Array.from({ length: 7 }, () => time(() => { field(n, 1, (x, z) => x * 0.01 + z * 0.02) }))
  const first = Array.from({ length: 7 }, () => time(() => { Shape.groundAt({ ...ground }, { x: 0, z: 0 }) }))
  const read = Array.from({ length: 7 }, () => time(() => { Shape.read(ground) }))
  table[`${n} by ${n}`] = {
    ...Object.fromEntries(shapes.map(({ side, took }) => [`Jolt builds the ${side}, ms`, stats(took)])),
    "Shape.heightfield": stats(make), "first groundAt after a load": stats(first), "Shape.read": stats(read)
  }
}
console.table(table)
