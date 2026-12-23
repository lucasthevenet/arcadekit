import { Schema } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { Race, RaceLogic } from "../race/race.ts"

export const Keys = Input.actions("Relay", {
  Confirm: Input.button([Input.key("Enter")]),
  Pause: Input.button([Input.key("KeyP")])
})

/** The screens say what happened. Only the relay knows what comes next. */
export class Confirmed extends Message.make("Confirmed") {}

const confirming = { emits: [Confirmed], input: { Confirm: Keys.Confirm } } as const

export const Lobby = Scene.local({ name: "Lobby", ...confirming })
export const LobbyLogic = Lobby.logic({ on: { Confirm: $ => $.emit(new Confirmed()) } })

/** While the menu exists, nothing below it hears a key. */
export const PauseMenu = Scene.local({ name: "PauseMenu", ...confirming, captures: "all" })
export const PauseMenuLogic = PauseMenu.logic({ on: { Confirm: $ => $.emit(new Confirmed()) } })

export const Results = Scene.local({
  name: "Results", ...confirming, props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int })
})
export const ResultsLogic = Results.logic({ on: { Confirm: $ => $.emit(new Confirmed()) } })

/** Continue a saved race. It opens paused. */
export class Resume extends Message.make("Resume", { runId: Schema.String, checkpoint: Schema.String }) {}

export const WindRelay = Scene.local({
  name: "WindRelay",
  model: Schema.Union([
    Schema.TaggedStruct("Lobby", {}),
    Schema.TaggedStruct("Racing", {
      runId: Schema.String, paused: Schema.Boolean, checkpoint: Schema.NullOr(Schema.String)
    }),
    Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
  ]),
  accepts: [Resume],
  input: { Pause: Keys.Pause }
})

export const WindRelayLogic = WindRelay.logic({
  uses: [Scene.optional(Lobby), Scene.optional(Race), Scene.optional(PauseMenu), Scene.optional(Results)],
  children: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.child(LobbyLogic),
    race: model._tag === "Racing" && Session.local(RaceLogic, {
      props: { runId: model.runId }, frozen: model.paused,
      ...(model.checkpoint !== null && { resume: model.checkpoint })
    }),
    pause: model._tag === "Racing" && model.paused && Scene.child(PauseMenuLogic),
    results: model._tag === "Results" &&
      Scene.child(ResultsLogic, { props: { runId: model.runId, ticks: model.ticks } })
  }),
  init: () => ({ _tag: "Lobby" as const }),
  on: {
    Resume: ($, { runId, checkpoint }) => $.set({ _tag: "Racing", runId, paused: true, checkpoint }),
    Pause: $ => $.model._tag === "Racing" ? $.set({ ...$.model, paused: true }) : $,
    Lobby: { Confirmed: $ => $.set({ _tag: "Racing", runId: "practice", paused: false, checkpoint: null }) },
    PauseMenu: { Confirmed: $ => $.model._tag === "Racing" ? $.set({ ...$.model, paused: false }) : $ },
    Race: { Finished: ($, { runId, ticks }) => $.set({ _tag: "Results", runId, ticks }) },
    Results: { Confirmed: $ => $.set({ _tag: "Lobby" }) }
  }
})
