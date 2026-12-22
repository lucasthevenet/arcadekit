/** The views of the landing: the world on a canvas, and the page that holds it and the result beside it. */
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Query } from "arcadekit/ecs"
import { Body } from "arcadekit/physics/2d"
import type { Physics2D } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { landing, settings } from "./landing.ts"

/** Space drops a new ball, by key or by the button that sends the same message. */
export const Pad = Actions.actions("landing", {
  again: Actions.button([Actions.key("Space"), Actions.press()])
})

/** The page's button and the Space key ask for the same thing. */
export class Again extends Message.make("Again") {}

const visible = Query.make({ read: { pose: Body.Pose, body: Body.Config } })

/** The page is built where the engine is, because the scene it shows carries the engine's components. */
export const drop = (physics: Physics2D.Integration) => {
  const { Landing, LandingLogic } = landing(physics)

  const Drop = Scene.local({
    name: "Drop",
    model: Schema.Struct({ run: Schema.Int, ticks: Schema.NullOr(Schema.Int) }),
    messages: [Again],
    input: Pad,
    shares: ({ model }) => model
  })

  const again = (model: { readonly run: number; readonly ticks: number | null }) =>
    model.ticks === null ? model : { run: model.run + 1, ticks: null }

  const DropLogic = Drop.logic({
    uses: [Scene.optional(Landing)],
    children: ({ model }) => ({
      // A new run is a new session, so the old solver and its bodies go when the key changes.
      landing: model.ticks === null && Session.local(LandingLogic, { key: String(model.run) })
    }),
    init: () => ({ run: 0, ticks: null }),
    update: { Again: $ => $.set(again($.model)) },
    press: { again: $ => $.set(again($.model)) },
    on: { Landing: { Landed: ($, { ticks }) => $.set({ run: $.model.run, ticks }) } }
  })

  const LandingPanel = Canvas.scene(LandingLogic).make({
    size: [480, 320],
    view: (h, model) => {
      const gate = model.crossed ? "#78ebcc" : "#90a7c1"
      return [
        h.rect("sky", { x: 0, y: 0, width: 480, height: 320, fill: "#102a43" }),
        ...h.world.rows(visible).map(({ body, pose, entity }) => {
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
        }),
        h.text("gate", {
          x: 296, y: 185, font: "15px sans-serif", fill: gate,
          value: model.crossed ? "Gate crossed" : "Sensor"
        })
      ]
    }
  })

  const LandingStage = Screen.scene(LandingLogic).make({
    view: h => h.viewport(LandingPanel, { label: "A ball falls through a sensor gate onto the floor." })
  })

  const DropView = Screen.scene(DropLogic).make({
    view: (h, model) => h.main.attrs({ class: "drop" }).children(
      h.children.landing(LandingStage),
      h.p.attrs({ id: "result", role: "status" }).children(
        model.ticks === null ? "Falling" : `Landed in ${model.ticks} ticks`
      ),
      h.button.attrs({ type: "button", id: "again" }).disabled(model.ticks === null)
        .on("click", new Again()).children("Drop again")
    )
  })

  return { Drop, DropLogic, Landing, LandingLogic, DropView }
}

/** The browser entry. Interrupt the fiber to release the host and the solver. */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make(settings)
    yield* Screen.run(drop(physics).DropView, element, { actions: [Pad] })
  })).pipe(Effect.provide(Layer.provide(Actions.layerBindings({ key: "landing" }), KeyValueStore.layerMemory)))
}
