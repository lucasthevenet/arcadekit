/** A whole first game: 200 cubes that move, with the shadow of a sun, smooth edges and glow. Its shader is in `color`. */
import { Effect, Schema } from "effect"
import { Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import * as Gpu from "./api.ts"

const Cubes = Scene.simulation({ name: "Cubes", model: Schema.Struct({ time: Schema.Finite }) })
const CubesLogic = Cubes.logic({ init: () => ({ time: 0 }), step: $ => $.evolve({ time: t => t + $.dt }) })

const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  cubes: Gpu.list({ at: "vec3f", turn: "angle", color: "color", heat: "f32" })
})
const cubes = Gpu.thing({
  each: world.cubes,
  shape: Gpu.box(),
  color: ({ each, at, normal }) => Gpu.wgsl`
    let facing = max(dot(${normal}, ${world.sun.toward}(${at})), 0.);
    let light = .15 + facing * ${world.sun.lit}(${at}, ${normal});
    return ${each.color} * (light + 6. * ${each.heat});`
})
const picture = Gpu.picture({ given: world, sees: { camera: [cubes], sun: [cubes] }, show: Gpu.glow(world.camera) })

const cubesView = (loaded: Gpu.Loaded<typeof world>) =>
  Gpu.scene(CubesLogic).make({
    size: "fill",
    view: h => h.show("cubes", loaded.with(({ screen }) => {
      const time = h.lerp(model => model.time)
      return {
        camera: Camera3D.make({
          viewport: Viewport.make(...screen), eye: Vec3.make(0, 13, 21), target: Vec3.zero, near: 1, far: 100,
          projection: { kind: "perspective", fov: 0.9 }
        }),
        sun: { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 17 },
        cubes: Array.from({ length: 200 }, (_, i) => ({
          at: [(i % 20) - 9.5, 1 + Math.sin(time * 2 + i), Math.floor(i / 20) * 2 - 9],
          turn: time + i,
          color: i % 7 ? 0x3380e6 : 0xff801a,
          heat: i % 7 ? 0 : 1
        }))
      }
    }))
  })

Effect.gen(function*() {
  const loaded = yield* Gpu.load(picture)
  yield* Browser.run(Browser.game(cubesView(loaded)), document.body, { actions: [] })
}).pipe(Effect.scoped, Effect.runFork)
