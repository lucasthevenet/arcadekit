// Throwaway spike, round 4: Wind Relay's scenes, with menus that own their messages.
// Copied from examples/relay/relay.ts. Lobby, Pause and Results now take their own messages and emit events,
// and WindRelay maps those events to its messages with Scene.child's onEmit, as it already does for Race's Finished.
import { Schema } from "effect"
import { Event, Message, Scene } from "arcadekit"
import { Race } from "../../examples/race/race.ts"

export class Start extends Message.make("Start", { input: { runId: Schema.String } }) {}
export class PauseRun extends Message.make("PauseRun") {}
export class Continue extends Message.make("Continue") {}
export class ReturnHome extends Message.make("ReturnHome") {}
class ShowResults extends Message.make("ShowResults", { input: { ticks: Schema.Int } }) {}

export class Begin extends Message.make("Begin") {}
export class Began extends Event.make("Began") {}
export const Lobby = Scene.define({ name: "Lobby", messages: [Begin], events: [Began] })
  .logic({ update: { Begin: $ => $.emit(new Began()) } })

export class Resume extends Message.make("Resume") {}
export class Leave extends Message.make("Leave") {}
export class Resumed extends Event.make("Resumed") {}
export class Left extends Event.make("Left") {}
export const Pause = Scene.define({ name: "Pause", messages: [Resume, Leave], events: [Resumed, Left] })
  .logic({ update: { Resume: $ => $.emit(new Resumed()), Leave: $ => $.emit(new Left()) } })

export class Back extends Message.make("Back") {}
export class WentBack extends Event.make("WentBack") {}
export const Results = Scene.define({
  name: "Results",
  props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int }),
  messages: [Back], events: [WentBack]
}).logic({ update: { Back: $ => $.emit(new WentBack()) } })

const Model = Schema.Union([
  Schema.TaggedStruct("Lobby", { paused: Schema.Boolean }),
  Schema.TaggedStruct("Racing", { runId: Schema.String, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
])
const home = () => ({ _tag: "Lobby", paused: false } as const)

export const WindRelay = Scene.define({
  name: "WindRelay", model: Model, clock: Race.spec.clock,
  messages: [Start, PauseRun, Continue, ReturnHome, ShowResults],
  children: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.child(Lobby, {
      props: {}, status: model.paused ? "sleeping" : "active",
      onEmit: { Began: () => new Start({ runId: "practice" }) }
    }),
    race: model._tag === "Racing" && Scene.child(Race, {
      key: model.runId, props: { runId: model.runId },
      status: model.paused ? "paused" : "active",
      onEmit: event => event._tag === "Finished" ? new ShowResults({ ticks: event.ticks }) : undefined
    }),
    pause: model._tag !== "Results" && model.paused && Scene.child(Pause, {
      props: {}, onEmit: { Resumed: () => new Continue(), Left: () => new ReturnHome() }
    }),
    results: model._tag === "Results" && Scene.child(Results, {
      props: { runId: model.runId, ticks: model.ticks },
      onEmit: { WentBack: () => new ReturnHome() }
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
