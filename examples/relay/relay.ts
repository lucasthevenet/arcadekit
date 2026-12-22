import { Schema } from "effect"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
import { Race, RaceLogic } from "../race/race.ts"

export const Keys = Actions.actions("relay", {
  confirm: Actions.button([Actions.key("Enter")]),
  boost: Actions.button([Actions.key("Space")]),
  pause: Actions.button([Actions.key("KeyP")])
})

/** The screens say what happened. Only the relay knows what comes next. */
export class Confirmed extends Event.make("Confirmed") {}

const confirming = { events: [Confirmed], input: { confirm: Keys.confirm } } as const

export const Lobby = Scene.local({ name: "Lobby", ...confirming })
export const LobbyLogic = Lobby.logic({ press: { confirm: $ => $.emit(new Confirmed()) } })

/** While the menu exists, nothing below it hears a key. */
export const Pause = Scene.local({ name: "Pause", ...confirming, captures: "all" })
export const PauseLogic = Pause.logic({ press: { confirm: $ => $.emit(new Confirmed()) } })

export const Results = Scene.local({
  name: "Results", ...confirming, props: Schema.Struct({ runId: Schema.String, ticks: Schema.Int })
})
export const ResultsLogic = Results.logic({ press: { confirm: $ => $.emit(new Confirmed()) } })

/** Continue a saved race. It opens paused. */
export class Resume extends Message.make("Resume", {
  input: { runId: Schema.String, checkpoint: Schema.String }
}) {}

export const WindRelay = Scene.local({
  name: "WindRelay",
  model: Schema.Union([
    Schema.TaggedStruct("Lobby", {}),
    Schema.TaggedStruct("Racing", {
      runId: Schema.String, paused: Schema.Boolean, checkpoint: Schema.NullOr(Schema.String)
    }),
    Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
  ]),
  messages: [Resume],
  input: { pause: Keys.pause }
})

export const WindRelayLogic = WindRelay.logic({
  uses: [Scene.optional(Lobby), Scene.optional(Race), Scene.optional(Pause), Scene.optional(Results)],
  children: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.child(LobbyLogic),
    race: model._tag === "Racing" && Session.local(RaceLogic, {
      props: { runId: model.runId }, frozen: model.paused,
      ...(model.checkpoint !== null && { resume: model.checkpoint })
    }),
    pause: model._tag === "Racing" && model.paused && Scene.child(PauseLogic),
    results: model._tag === "Results" &&
      Scene.child(ResultsLogic, { props: { runId: model.runId, ticks: model.ticks } })
  }),
  init: () => ({ _tag: "Lobby" as const }),
  update: {
    Resume: ($, { runId, checkpoint }) => $.set({ _tag: "Racing", runId, paused: true, checkpoint })
  },
  press: {
    pause: $ => $.model._tag === "Racing" ? $.set({ ...$.model, paused: true }) : $
  },
  on: {
    Lobby: { Confirmed: $ => $.set({ _tag: "Racing", runId: "practice", paused: false, checkpoint: null }) },
    Pause: { Confirmed: $ => $.model._tag === "Racing" ? $.set({ ...$.model, paused: false }) : $ },
    Race: { Finished: ($, { runId, ticks }) => $.set({ _tag: "Results", runId, ticks }) },
    Results: { Confirmed: $ => $.set({ _tag: "Lobby" }) }
  }
})
