import { Schema } from "effect"
import { Rpc } from "effect/rpc"
import * as Scene from "../src/Scene.ts"

// A separate module because the race and the relay call each other's clients.

export const Screen = Schema.Union([
  Schema.TaggedStruct("Lobby", {}),
  Schema.TaggedStruct("Racing", { runId: Schema.String, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
])
export class WrongScreen extends Schema.TaggedError<WrongScreen>()("WrongScreen", { screen: Schema.String }) {}

export const WindRelay = Scene.make("WindRelay", [
  Rpc.make("Start", { payload: { runId: Schema.String }, error: WrongScreen }),
  Rpc.make("SetPaused", { payload: { paused: Schema.Boolean }, error: WrongScreen }),
  Rpc.make("ShowResults", { payload: { ticks: Schema.Int }, error: WrongScreen }),
  Rpc.make("ReturnHome"),
  Rpc.make("GetScreen", { success: Screen })
])
