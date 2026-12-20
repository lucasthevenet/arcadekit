import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Race } from "../race/race.ts"

export class Start extends Message.make("Start", { input: { runId: Schema.String } }) {}
export class PauseRun extends Message.make("PauseRun") {}
export class Continue extends Message.make("Continue") {}
export class ReturnHome extends Message.make("ReturnHome") {}

export const Lobby = Scene.define({ name: "Lobby" }).logic({})
export const Pause = Scene.define({ name: "Pause" }).logic({})
export const Results = Scene.define({
  name: "Results",
  props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int })
}).logic({})

class RaceFinished extends Message.make("RaceFinished", { input: { ticks: Schema.Int } }) {}
const Model = Schema.Union([
  Schema.TaggedStruct("Lobby", { paused: Schema.Boolean }),
  Schema.TaggedStruct("Racing", { runId: Schema.String, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
])
const home = () => ({ _tag: "Lobby", paused: false } as const)

export const WindRelay = Scene.define({
  name: "WindRelay", model: Model, clock: Race.spec.clock,
  messages: [Start, PauseRun, Continue, ReturnHome, RaceFinished],
  children: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.child(Lobby, {
      props: {}, status: model.paused ? "sleeping" : "active"
    }),
    race: model._tag === "Racing" && Scene.child(Race, {
      key: model.runId, props: { runId: model.runId },
      status: model.paused ? "paused" : "active"
    }),
    pause: model._tag !== "Results" && model.paused && Scene.child(Pause, { props: {} }),
    results: model._tag === "Results" && Scene.child(Results, {
      props: { runId: model.runId, ticks: model.ticks }
    })
  })
}).logic({
  init: home,
  onChild: { race: { Finished: ({ ticks }) => new RaceFinished({ ticks }) } },
  update: {
    RaceFinished: ($, { ticks }) => $.model._tag === "Racing"
      ? $.set({ _tag: "Results", runId: $.model.runId, ticks }) : $.model,
    Start: ($, { runId }) => $.set({ _tag: "Racing", runId, paused: false }),
    PauseRun: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: true }),
    Continue: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: false }),
    ReturnHome: $ => $.set(home())
  }
})
