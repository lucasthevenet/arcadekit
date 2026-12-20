import { Schema } from "effect"
import { Action, Event, Scene } from "arcadekit"

// An observable request for policy delivery and ordering tests.
export class RunRequested extends Event.make("RunRequested", { runId: Schema.String }) {}
export class Start extends Action.make("Start", { input: { runId: Schema.String } }) {}
export const Requests = Scene.define({
  name: "Requests", actions: [Start],
  events: [RunRequested]
}).logic({
  update: { Start: ($, { runId }) => $.emit(new RunRequested({ runId })) }
})
