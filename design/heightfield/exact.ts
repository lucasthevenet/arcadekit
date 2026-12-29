// How far the surface of the solver is from `Shape.groundAt`, by 20,000 rays.
import { Option } from "effect"
import { Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { random, rowsOf, Scene, settings } from "../../packages/jolt/test/scene.ts"
import { dt, field, sides, stats, time, withSolver } from "./shared.ts"

await withSolver(solver => {
  const table: Record<string, unknown> = {}
  for (const [name, ground] of [["256 by 256 of 1 m", field(256)], ["1000 by 1000 of 0.3 m", field(1000, 0.3)], ["100 by 30 of 0.5 m with holes", field(100, 0.5, (x, z) => Math.abs(x) < 3 && Math.abs(z) < 2 ? null : x * 0.2 + (z * 7 % 3), 30)]] as const) {
    for (const [side, as] of sides) {
      const r = random(3), world = settings(), scene = new Scene()
      scene.spawn(Body.fixed({ shape: as(ground) }), Vec3.zero)
      const frame = solver.restore(world, solver.step(world, undefined, rowsOf(scene.rows), dt))
      let worst = 0, turned = 0, other = 0
      const all: number[] = [], w = ground.columns * ground.cell / 2, d = ground.rows * ground.cell / 2
      for (let i = 0; i < 20000; i++) {
        const x = Math.fround(r.between(-w, w)), z = Math.fround(r.between(-d, d))
        const hit = Option.getOrUndefined(frame.raycast({ x, y: 50, z }, { x: 0, y: -1, z: 0 }, 100)), at = Option.getOrUndefined(Shape.groundAt(ground, { x, z }))
        if (!hit !== !at) { other++; continue }
        if (!hit || !at) continue
        const off = Math.abs(hit.point.y - at.height)
        all.push(off)
        worst = Math.max(worst, off)
        turned = Math.max(turned, Vec3.distance(hit.normal, at.normal))
      }
      all.sort((a, b) => a - b)
      const from = Array.from({ length: 2000 }, () => ({ x: r.between(-w, w), y: 30, z: r.between(-d, d) })), ms: number[] = []
      for (let i = 0; i < 9; i++) ms.push(time(() => { for (const at of from) frame.raycast(at, { x: 0.3, y: -1, z: 0.2 }, 100) }) / 2)
      table[`${name}, ${side}`] = { "worst mm": +(worst * 1000).toFixed(3), "median mm": +(all[all.length >> 1]! * 1000).toFixed(4), "worst normal": +turned.toFixed(5), "hit or miss differs": other, "µs a ray": stats(ms) }
    }
  }
  console.table(table)
})
