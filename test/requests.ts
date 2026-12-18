import { Schema } from "effect"
import { Action, Event, Scene } from "arcadekit"

// An observable request for policy delivery and ordering tests.
export class RunRequested extends Event.make("RunRequested", { runId: Schema.String }) {}
export class Start extends Action.make("Start", { input: { runId: Schema.String }, events: [RunRequested] }) {}
export const Requests = Scene.define({ name: "Requests", actions: [Start] }).logic({
  update: { Start: ($, { runId }) => $.emit(new RunRequested({ runId })) }
})
