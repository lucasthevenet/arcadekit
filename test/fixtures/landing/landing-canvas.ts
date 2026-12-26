/** The views of the landing: the world on a canvas, and the page that holds it and the result beside it. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Query } from "arcadekit/ecs"
import { Body } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Landed, Landing, LandingGame } from "./landing.ts"

/** Space drops a new ball, and so does the page's button. */
export const Pad = Input.actions("Landing", {
  Again: Input.button([Input.key("Space"), Input.press()])
})

const visible = Query.make({ read: { pose: Body.Pose, body: Body.Config } })

/** One ball on its way down. It ends when the ball lands, and the solver's bodies go with it. */
export class Fall extends Node.Service<Fall>()("Fall", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Landing", Session.local(LandingGame))
    const landed = yield* Node.signal<number>()
    yield* Node.connect(match.heard(Landed), ({ ticks }) => Effect.andThen(landed.emit(ticks), Node.free))
    return { match, landed }
  })
}) {}

export class Drop extends Node.Service<Drop>()("Drop", {
  make: Effect.fnUntraced(function*() {
    /** How long the last ball fell. Nothing, while one is falling. */
    const ticks = yield* Node.state<number | null>(null)
    const falls = yield* Node.group("Falls", Fall, ({ landed }) => Node.connect(landed, ticks.set))
    yield* falls.spawn()
    yield* Node.connect(Node.pressed(Pad.Again), Effect.fnUntraced(function*() {
      if ((yield* ticks.get) === null) return
      yield* ticks.set(null)
      yield* falls.spawn()
    }))
    return { ticks: ticks.get }
  })
}) {}

const LandingPanel = Canvas.node(Landing, { size: [480, 320] }, Effect.fnUntraced(function*(h, landing) {
  const crossed = yield* landing.crossed, air = yield* landing.air
  const gate = crossed ? "#78ebcc" : "#90a7c1"
  return [
    h.rect("sky", { x: 0, y: 0, width: 480, height: 320, fill: "#102a43" }),
    ...air.rows(visible).map(({ body, pose, entity }) => {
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
      value: crossed ? "Gate crossed" : "Sensor"
    })
  ]
}))

const FallView = Browser.node(Fall, (h, { match }) =>
  h.div(h.session(match, LandingPanel, { label: "A ball falls through a sensor gate onto the floor." })))

export const DropView = Browser.node(Drop, Effect.fnUntraced(function*(h, drop) {
  const ticks = yield* drop.ticks
  return h.main.attrs({ class: "drop" }).children(
    ...h.nodes(FallView),
    h.p.attrs({ id: "result", role: "status" }).children(ticks === null ? "Falling" : `Landed in ${ticks} ticks`),
    h.button.attrs({ type: "button", id: "again" }).disabled(ticks === null).on("click", Pad.Again).children("Drop again")
  )
}))

/** The browser entry. Interrupt the fiber to release the host and the solver. */
export const play = (element: HTMLElement) =>
  Effect.scoped(Browser.run(DropView, element, { actions: [Pad] })).pipe(Effect.provide([
    Rapier2D.layer,
    Layer.provide(Input.layerBindings({ key: "landing" }), KeyValueStore.layerMemory)
  ]))
