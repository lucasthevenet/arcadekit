/**
 * Coral Loop on Three.js. The same scene and course as the other two, drawn in three dimensions.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Screen } from "arcadekit/browser"
import { Three } from "@arcadekit/three"
import { GarageLogic, Pad, SprintLogic } from "../assets/assets.ts"

export const panel = Three.configure({ background: 0x246b7a, antialias: true, pixelRatio: 2 })
  .scene(SprintLogic)
  .make({
    size: [480, 200],
    view(h) {
      const toWorld = (pixel: number) => pixel / 50 - 4.8
      const x = toWorld(h.lerp(m => m.x) + 24)
      const finish = toWorld(h.props.course.finish)
      const box = (key: string, color: number, position: Three.Vec3, scale: Three.Vec3) =>
        h.box(key, { color, position, scale, lit: true })
      return h.group("circuit",
        h.camera("eye", { projection: "orthographic", height: 4, position: [0, 5, 8], lookAt: [0, 0, 0] }),
        h.ambientLight("sky", { intensity: 1.6 }),
        h.directionalLight("sun", { position: [4, 8, 2], intensity: 2.5 }),
        box("water", 0x31959e, [0, -0.5, 0], [12, 0.1, 12]),
        box("pier", 0x293e5b, [0, -0.4, -2.4], [12, 0.3, 0.9]),
        box("road", 0x364764, [0, -0.24, 0.7], [11, 0.48, 2.6]),
        ...Array.from({ length: 16 }, (_, i) =>
          box("lane" + i, 0x8494a6, [i * 0.6 - 4.64, 0, 1.64], [0.32, 0.01, 0.07])),
        ...[-0.58, 1.98].map(z => box("rail" + z, 0xffbd83, [0, 0.04, z], [11, 0.08, 0.1])),
        h.group("finish", { position: [finish, 0, 0.7] }, ...Array.from({ length: 12 }, (_, i) =>
          box(String(i), 0xfffae1, [0.2 * (i % 2), 0, -1.1 + i * 0.2], [0.2, 0.01, 0.2]))),
        h.group("skyline", ...Array.from({ length: 22 }, (_, i) => {
          const height = 0.28 + (i * i * 13 % 23) / 31
          return box(String(i), i % 3 ? 0x475078 : 0xe58678, [i * 0.46 - 4.8, height / 2 - 0.25, -2.4],
            [0.42, height, 0.6])
        })),
        h.group("car", { position: [x, 0, 0.7] },
          h.sphere("shadow", { color: 0x182538, position: [-0.03, 0.01, 0.06], scale: [1.1, 0.02, 0.78] }),
          box("body", 0xff704d, [0, 0.23, 0], [0.96, 0.24, 0.54]),
          box("lamp", 0xfff4cd, [0.45, 0.26, 0.23], [0.08, 0.08, 0.1]),
          box("glass", 0xa3f2e4, [-0.06, 0.42, 0], [0.52, 0.14, 0.46]),
          box("roof", 0xffba60, [-0.06, 0.51, 0], [0.43, 0.06, 0.48]),
          ...[-0.31, 0.31].map(dx => h.sphere("wheel" + dx,
            { color: 0x131f36, position: [dx, 0.14, 0.26], scale: [0.28, 0.28, 0.16], lit: true })),
          ...[-0.31, 0.31].map(dx => h.sphere("rim" + dx,
            { color: 0xffdda4, position: [dx, 0.14, 0.34], scale: [0.14, 0.14, 0.04], lit: true }))))
    }
  })


/** The page around the track, and the root that selects the sprint once the garage has its course. */
export const sprint = Screen.scene(SprintLogic).make({
  view: h => h.div(h.viewport(panel, { label: "Coral Loop on Three.js. Press Space to send the car back to the start." }))
})

export const screen = Screen.scene(GarageLogic).make({
  view: h => h.main(h.children.sprint(sprint))
})

const bindings = Layer.provide(Actions.layerBindings({ key: "three-circuit" }), KeyValueStore.layerMemory)

export const play = (element: HTMLElement) =>
  Screen.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(bindings), Effect.provide(Asset.layer()))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
