import { Schema } from "effect"
import { Event, Input, Player, Scene } from "../../api/index.ts"

export const Drive = Input.controls("Drive", {
  steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.seat(1, Input.keys("KeyA", "KeyD")), Input.padAxis("LeftX")]),
  throttle: Input.axis([Input.keys("ControlRight", "ShiftRight"), Input.seat(1, Input.keys("KeyS", "KeyW")), Input.padValue("RightTrigger")]),
  boost: Input.button([Input.key("Space"), Input.seat(1, Input.key("KeyQ")), Input.pad("South")]),
  inventory: Input.button([Input.key("KeyI"), Input.seat(1, Input.key("KeyE")), Input.pad("North")])
})

export const Item = Schema.Literals(["fuel", "anchor"])

export class LapCompleted extends Event.make("LapCompleted", { lap: Schema.Int }) {}

export const Boat = Scene.define({
  name: "Boat",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Int }),
  model: Schema.Struct({
    x: Schema.Finite, y: Schema.Finite, heading: Schema.Finite, speed: Schema.Finite,
    buoy: Schema.Int, lap: Schema.Int,
    boost: Schema.Int, items: Schema.Array(Item), open: Schema.Boolean
  }),
  events: [LapCompleted],
  input: Drive
})
