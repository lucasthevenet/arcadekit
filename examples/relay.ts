import { Schema } from "effect"
import { Action, Event, Simulation, Route, Scene, Tick } from "arcadekit"
import { Finished, Race } from "./race.ts"

export class RunRequested extends Event.make("RunRequested", { runId: Schema.String }) {}
export class Start extends Action.make("Start", { input: { runId: Schema.String }, events: [RunRequested] }) {}
export class Resumed extends Event.make("Resumed") {}
export class Continue extends Action.make("Continue", { events: [Resumed] }) {}
export class Returned extends Event.make("Returned") {}
export class ReturnHome extends Action.make("ReturnHome", { events: [Returned] }) {}

export const Lobby = Scene.define({
  name: "Lobby", clock: Tick.fixed(60), model: Schema.Struct({}), actions: [Start]
}).logic({
  init: () => ({}),
  decide: { Start: (_, action) => [new RunRequested({ runId: action.runId })] },
  evolve: { RunRequested: m => m }
})

export const Pause = Scene.define({
  name: "Pause", clock: Tick.fixed(60), model: Schema.Struct({}), actions: [Continue]
}).logic({
  init: () => ({}),
  decide: { Continue: () => [new Resumed()] },
  evolve: { Resumed: m => m }
})

export const Results = Scene.define({
  name: "Results", clock: Tick.fixed(60),
  props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int }),
  model: Schema.Struct({}), actions: [ReturnHome]
}).logic({
  init: () => ({}),
  decide: { ReturnHome: () => [new Returned()] },
  evolve: { Returned: m => m }
})

export const Relay = Simulation.make({
  name: "WindRelay",
  initial: Lobby,
  scenes: [Lobby, Race, Pause, Results],
  routes: [
    Route.on(Lobby, RunRequested, e => Scene.replace(Race, { runId: e.runId })),
    Route.on(Pause, Resumed, () => Scene.pop()),
    Route.on(Race, Finished, (e, ctx) => Scene.replace(Results, {
      runId: ctx.props.runId, ticks: e.ticks
    })),
    Route.on(Results, Returned, () => Scene.replace(Lobby, {}))
  ]
})
