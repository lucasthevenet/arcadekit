/**
 * Coral Loop on PixiJS. One scene, one course, one surface; only the drawing vocabulary differs from the others.
 *
 * The car texture is the panel's, so `withAssets` names it and the surface that draws the panel holds the lease.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Screen } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Art, GarageLogic, Pad, SprintLogic } from "../assets/assets.ts"

export const panel = Pixi.configure({ background: 0x12243e, pixelRatio: 2, scaleMode: "nearest" })
  .scene(SprintLogic)
  .withAssets({ car: Art.car })
  .make({
    size: [480, 200],
    view(h, model) {
      const { name, start, finish } = h.props.course
      const x = h.lerp(m => m.x)
      const done = model.x === finish
      const status = done ? "FINISH   /   SPACE TO RESTART" : Math.floor(100 * (x - start) / (finish - start)) + "%"
      const stripe = (key: string, y: number, height: number, fill: number) =>
        h.rect(key, { y, width: 480, height, fill })
      return h.container("circuit",
        stripe("sky", 42, 46, 0xeb796f),
        h.circle("sun", { x: 348, y: 86, radius: 34, fill: 0xffde91 }),
        h.container("skyline", ...Array.from({ length: 42 }, (_, i) => {
          const height = 6 + (13 * i * i) % 23
          return h.rect(String(i), { x: i * 12, y: 90 - height, width: 13, height, fill: i % 3 ? 0x47436a : 0x3d395e })
        })),
        stripe("water", 88, 28, 0x2f96a0),
        ...[94, 101, 109].map((y, i) =>
          h.rect("glint" + i, { x: 316 + i * 8, y, width: 64 - i * 16, height: 2, fill: 0xffce91 })),
        stripe("wall", 116, 4, 0x12243e),
        stripe("curb", 120, 4, 0xffcf92),
        stripe("road", 124, 56, 0x2b4058),
        ...Array.from({ length: 16 }, (_, i) =>
          h.rect("lane" + i, { x: i * 30, y: 172, width: 16, height: 2, fill: 0x74869c })),
        h.container("finish", { x: finish, y: 124 }, ...Array.from({ length: 8 }, (_, i) =>
          h.rect(String(i), { x: 7 * (i % 2), y: 7 * i, width: 7, height: 7, fill: 0xfffae1 }))),
        h.sprite("car", h.assets.car, { x, y: 134, width: 48, height: 32 }),
        h.text("title", name.toUpperCase(), { x: 16, y: 11, fill: 0xfffae1, fontSize: 18 }),
        h.text("status", status, { x: 464, y: 14, anchor: [1, 0], fill: 0x81f3dd, fontSize: 13 }))
    }
  })


/** The page around the track, and the root that selects the sprint once the garage has its course. */
export const sprint = Screen.scene(SprintLogic).make({
  view: h => h.div(h.viewport(panel, { label: "Coral Loop on PixiJS. Press Space to send the car back to the start." }))
})

export const screen = Screen.scene(GarageLogic).make({
  view: h => h.main(h.children.sprint(sprint))
})

const bindings = Layer.provide(Actions.layerBindings({ key: "pixi-circuit" }), KeyValueStore.layerMemory)

export const play = (element: HTMLElement) =>
  Screen.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(bindings), Effect.provide(Asset.layer()))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
