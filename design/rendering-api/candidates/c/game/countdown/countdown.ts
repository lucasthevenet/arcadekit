import { Schema } from "effect"
import { Canvas, Event, Scene } from "../../api/index.ts"
import { Drive } from "../boat/contract.ts"

export class Go extends Event.make("Go") {}

export const Countdown = Scene.define({ name: "Countdown", model: Schema.Struct({ left: Schema.Int }), events: [Go] })

export const CountdownLogic = Countdown.logic({
  init: () => ({ left: 180 }),
  captures: [Drive],
  step: $ => $.model.left > 1 ? $.evolve({ left: n => n - 1 }) : $.emit(new Go())
})

export const CountdownView = Canvas.scene(CountdownLogic).make({
  view: (h, { left }) => h.text("left", { x: 0, y: 0, value: String(Math.ceil(left / 60)), fill: "#fff" })
})
