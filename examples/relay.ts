import { Schema } from "effect"
import { Action, Simulation, Scene } from "arcadekit"
import { Race } from "./race.ts"

export class Start extends Action.make("Start", { input: { runId: Schema.String } }) {}
export class PauseRun extends Action.make("PauseRun") {}
export class Continue extends Action.make("Continue") {}
export class ReturnHome extends Action.make("ReturnHome") {}

export const Lobby = Scene.define({ name: "Lobby" }).logic({})
export const Pause = Scene.define({ name: "Pause" }).logic({})
export const Results = Scene.define({
  name: "Results",
  props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int })
}).logic({})

const lobby = Scene.child(Lobby, { props: {} })
const run = ({ runId }: Scene.Props<typeof Race.spec>) => Scene.child(Race, {
  props: { runId },
  onEmit: {
    Finished: ($, { ticks }) => $.run(Scene.replace(Results, { runId, ticks }))
  }
})

export const WindRelay = Scene.define({
  name: "WindRelay", actions: [Start, PauseRun, Continue, ReturnHome]
}).logic({
  initial: lobby,
  children: [Race, Pause, Results],
  restoreChild: { Race: run },
  update: {
    Start: ($, { runId }) => $.run(Scene.replace(run({ runId }))),
    PauseRun: $ => $.run(Scene.push(Pause, {})),
    Continue: $ => $.run(Scene.pop()),
    ReturnHome: $ => $.run(Scene.replace(lobby))
  }
})

export const Relay = Simulation.fromScene(WindRelay)
