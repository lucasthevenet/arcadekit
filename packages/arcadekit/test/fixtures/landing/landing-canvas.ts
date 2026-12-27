/** The views of the landing: the world on a canvas, and the page that holds it and the result beside it. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Landed, Landing, LandingGame } from "./landing.ts"

/** Space drops a new ball, and so does the page's button. */
export const Pad = Input.actions("Landing", {
  Again: Input.button()
})
export const PadKeys = Input.bind(Pad, { Again: [Input.key("Space"), Input.pointerDown()] })

class LandingView extends Node.Service<LandingView>()("LandingView", {
  make: (landing: Node.Observed<typeof Landing>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const crossed = yield* landing.crossed, bodies = yield* landing.bodies
    const gate = crossed ? "#78ebcc" : "#90a7c1"
    return [
      h.rect("sky", { x: 0, y: 0, width: 480, height: 320, fill: "#102a43" }),
      ...bodies.map(({ body, pose, entity }) => {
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
}) {}

/** One ball on its way down. It ends when the ball lands, and the solver's bodies go with it. */
export class Fall extends Node.Service<Fall>()("Fall", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Landing", LandingGame)
    yield* Node.follow(Landing, LandingView, { in: match })
    const landed = yield* Node.signal<number>()
    yield* Node.connect(match.heard(Landed), ({ ticks }) => Effect.andThen(landed.emit(ticks), Node.free))
    return { landed }
  })
}) {}

export class Drop extends Node.Service<Drop>()("Drop", {
  make: Effect.fnUntraced(function*() {
    /** How long the last ball fell. Nothing, while one is falling. */
    const ticks = yield* Node.state<number | null>(null)
    const falls = yield* Node.group("Falls", Fall, ({ landed }) => Node.connect(landed, ticks.set))
    yield* falls.spawn()
    yield* Node.connect(Seat.anyone.pressed(Pad.Again), Effect.fnUntraced(function*() {
      if ((yield* ticks.get) === null) return
      yield* ticks.set(null)
      yield* falls.spawn()
    }))
    return { ticks: ticks.get }
  })
}) {}

const FallView = Browser.surface(Fall, {
  size: [480, 320], label: "A ball falls through a sensor gate onto the floor."
})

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
  Effect.scoped(Browser.run(DropView, element).pipe(Effect.provide(Input.layer(PadKeys)))).pipe(Effect.provide([
    Rapier2D.layer, Canvas.layer,
    Layer.provide(Input.layerStore({ key: "landing" }), KeyValueStore.layerMemory)
  ]))
