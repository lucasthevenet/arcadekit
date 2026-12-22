import { Schema } from "effect"
import { Input, Message, Scene } from "../../api/index.ts"

export const Shell = Input.controls("Shell", {
  screenshot: Input.button([Input.key("F12")], { global: true })
})

export class Leave extends Message.make("Leave") {}

export const Game = Scene.define({
  name: "Game", local: true,
  props: Schema.Struct({ room: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({ route: Schema.Literals(["title", "race"]) }),
  messages: [Leave], input: Shell
})
