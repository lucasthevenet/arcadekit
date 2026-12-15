import assert from "node:assert/strict"
import { Particles } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"

const e = Particles.make({ capacity: 50000, speed: [1, 2], size: [6, 1], lifetime: [200, 210] })
const row = {} as Particles.Quad
e.burst(Vec2.zero, 50000)
let checksum = 0
const start = performance.now()
for (let frame = 0; frame < 120; frame++) {
  e.step()
  for (let i = 0; i < e.count; i++) { e.write(row, i); checksum += row.x }
}
assert.equal(e.count, 50000)
assert.ok(Number.isFinite(checksum))
console.log({ particles: e.count, frames: 120, updateAndWriteMs: performance.now() - start })
