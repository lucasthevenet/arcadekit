/**
 * Coral Loop on Three.js. The same game and course as the other two, drawn in three dimensions.
 */
import { Effect, Fiber } from "effect"
import { Input, Node, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { garageOf, type OnCourse, PadKeys, Sprint, SprintGame } from "../../../packages/arcadekit/test/fixtures/assets/assets.ts"

const Coral = Three.configure({ background: 0x246b7a, antialias: true, pixelRatio: 2 }).layer

/** It looks down at the pier from where it stands. */
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 5, z: 8 })
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 4, lookAt: [0, 0, 0] })
  })
}) {}

class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: Effect.fnUntraced(function*({ course, x: at }: Node.Observed<typeof Sprint>) {
    const toWorld = (pixel: number) => pixel / 50 - 4.8
    const finish = toWorld(course.finish)
    yield* Eye.add("Eye")
    yield* Three.paint(Effect.fnUntraced(function*(h) {
      const x = toWorld((yield* Node.between(at)) + 24)
      const box = (key: string, color: number, position: Three.Vec3, scale: Three.Vec3) =>
        h.box(key, { color, position, scale, lit: true })
      return h.group("circuit",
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
    }))
  })
}) {}

class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ course }: OnCourse) {
    const match = yield* Session.add("Match", SprintGame, { props: { course } })
    yield* Node.follow(Sprint, SprintView, { in: match })
    return { match }
  })
}) {}

const track = Browser.surface(Run, { size: [480, 200] })

/** The page around the track, and the root that shows it once the garage has its course. */
const RunView = Browser.node(Run, h =>
  h.div(h.viewport(track, { label: "Coral Loop on Three.js. Press Space to send the car back to the start." })))

export const screen = Browser.node(garageOf(Run), h => h.main(...h.nodes(RunView)))

export const play = (element: HTMLElement) =>
  Browser.run(screen, element).pipe(Effect.provide([Asset.layer(), Coral, Input.layer(PadKeys)]))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
