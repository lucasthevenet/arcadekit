import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Race } from "../race/race.ts"

export class Start extends Message.make("Start", { input: { runId: Schema.String } }) {}
export class PauseRun extends Message.make("PauseRun") {}
export class Continue extends Message.make("Continue") {}
export class ReturnHome extends Message.make("ReturnHome") {}
class ShowResults extends Message.make("ShowResults", { input: { ticks: Schema.Int } }) {}

export const Lobby = Scene.define({ name: "Lobby" }).logic({})
export const Pause = Scene.define({ name: "Pause" }).logic({})
export const Results = Scene.define({
  name: "Results",
  props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int })
}).logic({})

const Model = Schema.Union([
  Schema.TaggedStruct("Lobby", { paused: Schema.Boolean }),
  Schema.TaggedStruct("Racing", { runId: Schema.String, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
])
const home = () => ({ _tag: "Lobby", paused: false } as const)

export const WindRelay = Scene.define({
  name: "WindRelay", model: Model, clock: Race.spec.clock,
  messages: [Start, PauseRun, Continue, ReturnHome, ShowResults],
  mounts: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.hosted(Lobby, {
      props: {}, status: model.paused ? "sleeping" : "active"
    }),
    race: model._tag === "Racing" && Scene.hosted(Race, {
      key: model.runId, props: { runId: model.runId },
      status: model.paused ? "paused" : "active",
      onEmit: event => event._tag === "Finished" ? new ShowResults({ ticks: event.ticks }) : undefined
    }),
    pause: model._tag !== "Results" && model.paused && Scene.hosted(Pause, { props: {} }),
    results: model._tag === "Results" && Scene.hosted(Results, {
      props: { runId: model.runId, ticks: model.ticks }
    })
  })
}).logic({
  init: home,
  update: {
    Start: ($, { runId }) => $.set({ _tag: "Racing", runId, paused: false }),
    ShowResults: ($, { ticks }) => $.model._tag === "Racing"
      ? $.set({ _tag: "Results", runId: $.model.runId, ticks }) : $.model,
    PauseRun: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: true }),
    Continue: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: false }),
    ReturnHome: $ => $.set(home())
  }
})
