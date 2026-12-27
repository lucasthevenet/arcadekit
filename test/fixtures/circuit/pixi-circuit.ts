/**
 * Coral Loop on PixiJS. One game, one course, one surface; only the drawing vocabulary differs from the others.
 *
 * The car texture is the picture's, so the node that draws the car loads it and holds the lease.
 */
import { Effect, Fiber } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Art, garageOf, type OnCourse, PadKeys, Sprint, SprintGame } from "../../../packages/arcadekit/test/fixtures/assets/assets.ts"

const Coral = Pixi.configure({ background: 0x12243e, pixelRatio: 2, scaleMode: "nearest" }).layer

class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: Effect.fnUntraced(function*({ course: { name, start, finish }, x: at }: Node.Observed<typeof Sprint>) {
    const car = yield* Node.load(Art.car)
    yield* Pixi.paint(Effect.fnUntraced(function*(h) {
      const x = yield* Node.between(at), picture = yield* car
      const done = (yield* at) === finish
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
        ...(picture ? [h.sprite("car", picture, { x, y: 134, width: 48, height: 32 })] : []),
        h.text("title", name.toUpperCase(), { x: 16, y: 11, fill: 0xfffae1, fontSize: 18 }),
        h.text("status", status, { x: 464, y: 14, anchor: [1, 0], fill: 0x81f3dd, fontSize: 13 }))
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
  h.div(h.viewport(track, { label: "Coral Loop on PixiJS. Press Space to send the car back to the start." })))

export const screen = Browser.node(garageOf(Run), h => h.main(...h.nodes(RunView)))

export const play = (element: HTMLElement) =>
  Browser.run(screen, element).pipe(Effect.provide([Asset.layer(), Coral, Input.layer(PadKeys)]))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
