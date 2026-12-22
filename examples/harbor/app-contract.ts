import { Schema } from "effect"
import { Message, Player, Scene } from "arcadekit"
import { System } from "./controls.ts"

export class NewRace extends Message.make("NewRace", {
  input: { seats: Schema.Int, room: Schema.NullOr(Schema.String) }
}) {}
export class ToTitle extends Message.make("ToTitle", {}) {}
export class Quit extends Message.make("Quit", {}) {}

/** The root of the tree. Its own contract so the pause menu can message it without importing its logic. */
export const App = Scene.local({
  name: "Game",
  model: Schema.Union([
    Schema.TaggedStruct("Title", { lastWinner: Schema.NullOr(Player.Id) }),
    Schema.TaggedStruct("Race", { run: Schema.Int, seats: Schema.Int, room: Schema.NullOr(Schema.String) })
  ]),
  messages: [NewRace, ToTitle, Quit],
  input: { screenshot: System.screenshot }
})
