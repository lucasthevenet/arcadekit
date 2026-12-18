import { Effect, Schema } from "effect"
import { Action, Scene, Tick } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Query } from "arcadekit/ecs"
import { Body } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { landing, settings } from "./landing.ts"

class DropAgain extends Action.make("DropAgain") {}
const Result = Scene.define({
  name: "Result", clock: Tick.fixed(60), props: Schema.Struct({ ticks: Schema.Int }), model: Schema.Struct({})
}).logic({ init: () => ({}) })
const visible = Query.make({ read: { pose: Body.Pose, body: Body.Config } })

export const drop = Effect.gen(function*() {
  const { scene } = yield* landing
  const Drop = Scene.define({
    name: "Drop", clock: scene.spec.clock, actions: [DropAgain],
    model: Schema.Struct({ ticks: Schema.NullOr(Schema.Int) }),
    children: ({ model }) => ({
      landing: model.ticks === null && Scene.child(scene, {
        props: {},
        onEmit: {
          Contact: ($, event, state) => event.phase === "begin" && !event.sensor
            ? $.set({ ticks: state.tick }) : undefined
        }
      }),
      result: model.ticks !== null && Scene.child(Result, { props: { ticks: model.ticks } })
    })
  }).logic({
    init: () => ({ ticks: null }),
    update: { DropAgain: $ => $.set({ ticks: null }) }
  })
  return { Drop, scene }
})

/** Run with Effect.runFork(play(canvas)). Interrupt the fiber to release the host and solver. */
export function play(canvas: HTMLCanvasElement) {
  return Effect.gen(function*() {
    const { Drop, scene } = yield* drop
    const LandingView = Canvas.scene(scene).make({
      view(h, f) {
        const gate = f.model.crossed ? "#78ebcc" : "#90a7c1"
        const nodes = f.world.rows(visible).map(({ body, pose, entity }) => {
          const x = 240 + pose.x * 40
          const y = 280 - pose.y * 40
          const key = String(entity.index)
          if (body.shape.kind === "circle") {
            return h.circle(key, { x, y, radius: body.shape.radius * 40, fill: "#ffd16b" })
          }
          if (body.shape.kind !== "box") throw new Error("Unexpected landing shape")
          const width = body.shape.width * 40
          const height = body.shape.height * 40
          return h.rect(key, { x: x - width / 2, y: y - height / 2, width, height, fill: body.sensor ? gate : "#46617f" })
        })
        return [
          h.rect("sky", { x: 0, y: 0, width: 480, height: 320, fill: "#102a43" }),
          ...nodes,
          h.text("gate", { x: 296, y: 185, font: "15px sans-serif", fill: gate,
            value: f.model.crossed ? "Gate crossed" : "Sensor" })
        ]
      }
    })
    const ResultView = Canvas.scene(Result).make({
      view: (h, f) => [
        h.rect("sky", { x: 0, y: 0, width: 480, height: 320, fill: "#102a43" }),
        h.text("result", { x: 48, y: 130, font: "bold 30px sans-serif", fill: "#78ebcc",
          value: `Landed in ${f.props.ticks} ticks` }),
        h.text("again", { x: 48, y: 175, font: "18px sans-serif", fill: "#fff", value: "Space to drop again" })
      ]
    })
    const screen = Canvas.scene(Drop).make({
      size: [480, 320],
      view: h => [
        h.children.landing(LandingView),
        h.children.result(ResultView, { onPress: { Space: new DropAgain() } })
      ]
    })
    return yield* BrowserHost.run(screen, {}, canvas)
  }).pipe(Effect.provide(Rapier2D.layer(settings)))
}
