import { Particles } from "arcadekit/particles"
import { bloom } from "../examples/particles/particles.ts"
const { sparks } = bloom()
// @ts-expect-error count is read-only
sparks.count = 25
// @ts-expect-error speed range is required
Particles.make({ capacity: 10, size: [1, 0], lifetime: [1, 2] })
// @ts-expect-error batch writers require all quad fields
sparks.write({ x: 0, y: 3 }, 0)
