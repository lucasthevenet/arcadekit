/**
 * The numbers in DESIGN.md. Copy it to `packages/gpu/test/browser/gpu-measure.test.ts`, build the package, and run it with
 * `vitest run --project browser-gpu`. It writes `measured-*.txt`. It runs without the prototype too, and then `above` does nothing.
 */
import { it } from "@effect/vitest"
import { commands } from "vitest/browser"
import { Effect } from "effect"
import { Gpu } from "@arcadekit/gpu"
import { Quat } from "arcadekit/math"
import { services } from "../../../arcadekit/test/surfaces.ts"
import { play, type Shot } from "./gpu-pictures.ts"

type Size = readonly [number, number]
const small: Size = [240, 160], large: Size = [960, 640], minutes = 170_000
const row = { at: "vec3f", size: "vec3f", turn: "quat" } as const
const given = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), ground: Gpu.list(row), marks: Gpu.list(row), walls: Gpu.list(row) })
const red = () => Gpu.wgsl`vec3f(1., 0., 0.)`, green = () => Gpu.wgsl`vec3f(0., 1., 0.)`, blue = () => Gpu.wgsl`vec3f(0., 0., 1.)`
const shape = Gpu.square()
const picture = (above: number) => Gpu.picture({ given, show: given.camera, sees: { camera: [
  Gpu.thing({ each: given.ground, shape, color: red }), Gpu.thing({ each: given.marks, shape, above, color: green }),
  Gpu.thing({ each: given.walls, shape: Gpu.box(), color: blue })
] } })
const none = { x: 0, y: 0, z: 0, w: 1 }, up = Quat.normalize({ x: -1, y: 0, z: 0, w: 1 })
/** For each pixel 0 for the ground, 1 for a mark, 2 for a wall and -1 for nothing. */
const colors = ({ data }: Shot) => Array.from({ length: data.length / 4 }, (_, i) => [0, 1, 2].findIndex(k => data[i * 4 + k]! > 127))
const game = (above: number, size: Size) => Effect.gen(function*() {
  const game = yield* play(picture(above), { size })
  yield* game.ready({ camera: null, ground: null, marks: null, walls: null })
  return game
})
/** The same numbers from 0 to 1 in every run. */
function dice(seed: number) {
  return () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
}
const percent = (n: number) => `${(100 * n).toFixed(1)}%`
const write = (name: string, rows: readonly string[]) => Effect.promise(() => commands.writeFile(`measured-${name}.txt`, `${rows.join("\n")}\n`))

it.live("a wall right before another one", () => Effect.gen(function*() {
  const rows: string[] = []
  for (const [size, above, fov] of [[small, 0, 0.05], [small, 0, 0.9], [small, 1, 0.05], [small, 1, 0.9], [large, 0, 0.9]] as const) {
    const screen = yield* game(above, size)
    for (const away of [50, 200, 1000]) {
      const random = dice(9), scenes = Array.from({ length: 12 }, () => [random(), random(), random(), random()] as const)
      const line: string[] = []
      for (const gap of [1, 0.3, 0.1, 0.03, 0.01, 0.001]) {
        let wrong = 0, all = 0
        for (const [a, b, c, d] of scenes) {
          // The eye stands up to 70 degrees to the side of the walls, which are about as large as it is far.
          const side = a * 1.2, x = b * 3, y = c * 3, z = -d * 3, wide = away * (0.7 + 0.5 * b), less = wide * (0.8 + 0.15 * c)
          const camera = {
            eye: [x + Math.sin(side) * away, y + d * 0.4 * away, z + Math.cos(side) * away], target: [x + d, y, z],
            near: 0.1, far: 2000, projection: { kind: "perspective", fov }
          } as const
          const marks = [{ at: [x, y, z], size: [less, less, 1], turn: none }] as const
          const seen = colors(screen.show({ camera, ground: [{ at: [x, y, z - gap], size: [wide, wide, 1], turn: none }], marks, walls: null }))
          for (const [i, right] of colors(screen.show({ camera, ground: null, marks, walls: null })).entries()) {
            if (right !== 1) continue
            all++
            if (seen[i] === 0) wrong++
          }
        }
        line.push(`${gap} m ${percent(wrong / all)}`)
      }
      rows.push(`image ${size[0]}, above ${above}, lens ${fov}, ${away} m away | ${line.join(" | ")}`)
    }
  }
  yield* write("walls", rows)
}).pipe(Effect.scoped, Effect.provide(services)), minutes)

it.live("marks on a ground of one square", () => Effect.gen(function*() {
  const rows: string[] = [], random = dice(5), places = Array.from({ length: 24 }, () => [random(), random(), random()] as const)
  for (const above of [1, 2]) {
    const screen = yield* game(above, small)
    for (const high of [1.7, 10]) for (const wide of [20, 100, 200, 400, 700, 1000, 2000]) {
      let lost = 0, all = 0, scenes = 0
      for (const [a, b, c] of places) {
        const x = (a - 0.5) * wide * 0.95, z = (b - 0.5) * wide * 0.95, h = high * (1 + 0.2 * c)
        const data = {
          camera: { eye: [x, h, z], target: [x + 0.3 * h, 0, z - 12 * h], near: 0.1, far: 2000, projection: { kind: "perspective", fov: 1 } },
          ground: [{ at: [0, 0, 0], size: [wide, wide, 1], turn: up }], walls: null,
          marks: Array.from({ length: 120 }, (_, i) => ({ at: [x + (i % 3 - 1) * 2, 0, z - 3 - 4 * Math.floor(i / 3)], size: [1, 3, 1], turn: up } as const))
        } as const
        const seen = colors(screen.show(data)), before = lost
        for (const [i, right] of colors(screen.show({ ...data, ground: null })).entries()) {
          if (right !== 1) continue
          all++
          if (seen[i] === 0) lost++
        }
        if (lost > before) scenes++
      }
      rows.push(`above ${above}, eye ${high} m high, ground ${wide} m wide: ${percent(lost / all)} lost, in ${scenes} of ${places.length} places`)
    }
  }
  yield* write("grounds", rows)
}).pipe(Effect.scoped, Effect.provide(services)), minutes)

it.live("the foot of a wall that stands on a mark", () => Effect.gen(function*() {
  const rows: string[] = [], wide = { kind: "perspective", fov: 1 } as const, flat = { kind: "orthographic", height: 20 } as const
  for (const above of [1, 2, 4, 8]) {
    const screen = yield* game(above, small)
    for (const [name, high, away, projection, far] of [
      ["from 1.7 m high", 1.7, 15, wide, 2000], ["from 30 m high", 30, 60, wide, 2000],
      ["with a lens of 0.1, 200 m away", 1.7, 200, { kind: "perspective", fov: 0.1 }, 2000],
      ["without perspective, far 2000", 30, 60, flat, 2000], ["without perspective, far 20000", 30, 60, flat, 20000]
    ] as const) {
      let most = 0
      for (let k = 0; k < 6; k++) {
        const data = {
          camera: { eye: [k * 0.13, high, away + k * 0.07], target: [0, 0, 0], near: 0.1, far, projection },
          ground: [{ at: [0, 0, 0], size: [400, 400, 1], turn: up }], marks: [{ at: [0.3, 0, -10], size: [30, 30, 1], turn: up }],
          walls: [{ at: [0, 2, -0.5], size: [6, 4, 1], turn: none }]
        } as const
        const seen = colors(screen.show(data)), columns = new Array<number>(small[0]).fill(0)
        for (const [i, right] of colors(screen.show({ ...data, ground: null, marks: null })).entries()) {
          if (right === 2 && seen[i] === 1) columns[i % small[0]]!++
        }
        most = Math.max(most, ...columns)
      }
      rows.push(`above ${above}, ${name}: ${most} rows`)
    }
  }
  yield* write("foot", rows)
}).pipe(Effect.scoped, Effect.provide(services)), minutes)

it.live("the foot of a wall on a long road that passes below the eye", () => Effect.gen(function*() {
  const rows: string[] = []
  for (const above of [1, 2, 8]) {
    const screen = yield* game(above, small)
    for (const [high, away, fov] of [[1.7, 15, 1], [1.7, 100, 0.2], [10, 200, 0.2], [30, 1000, 0.05]] as const) {
      const most = [0, 0]
      // The same mark, once in tiles that end before the eye and once as one piece that the near plane cuts.
      for (const [way, long] of [[0, false], [1, true]] as const) for (let k = 0; k < 6; k++) {
        const wide = away / 5, x = k * 0.013 * wide, start = -away - 2 * wide
        const marks = long ? [{ at: [0, 0, 0], size: [wide * 2, away * 4, 1], turn: up }] as const
          : Array.from({ length: 12 }, (_, i) => ({ at: [0, 0, start + (i + 0.5) * wide / 3], size: [wide * 2, wide / 3, 1], turn: up } as const))
        const data = {
          camera: { eye: [x, high, 0], target: [0, 0, -away], near: 0.1, far: 2000, projection: { kind: "perspective", fov } },
          ground: null, marks, walls: [{ at: [0, wide / 4, -away], size: [wide / 2, wide / 2, wide / 20], turn: none }]
        } as const
        const seen = colors(screen.show(data)), columns = new Array<number>(small[0]).fill(0)
        for (const [i, right] of colors(screen.show({ ...data, marks: null })).entries()) {
          if (right === 2 && seen[i] === 1) columns[i % small[0]]!++
        }
        most[way] = Math.max(most[way]!, ...columns)
      }
      rows.push(`above ${above}, eye ${high} m high, wall ${away} m away: ${most[0]} rows on tiles, ${most[1]} on one piece`)
    }
  }
  yield* write("long", rows)
}).pipe(Effect.scoped, Effect.provide(services)), minutes)
