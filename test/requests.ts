import { Schema } from "effect"
import { Message, Event, Scene } from "arcadekit"

// An observable request for policy delivery and ordering tests.
export class RunRequested extends Event.make("RunRequested", { runId: Schema.String }) {}
export class Start extends Message.make("Start", { input: { runId: Schema.String } }) {}
export const Requests = Scene.define({
  name: "Requests", messages: [Start],
  events: [RunRequested]
}).logic({
  update: { Start: ($, { runId }) => $.emit(new RunRequested({ runId })) }
})
