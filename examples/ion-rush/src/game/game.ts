import { Input, Scene, Session } from "arcadekit"
import { Schema, type Effect } from "effect"
import { Race, RaceLogic } from "../race/race.ts"

export const Menu = Input.actions("Menu", {
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Controls: Input.button([Input.key("KeyC"), Input.pad("West")]),
  Restart: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Leave: Input.button([Input.pad("Select")]),
  Sound: Input.button([Input.key("KeyM")]),
  Fullscreen: Input.button()
})

export const Game = Scene.local({
  name: "IonRush",
  model: Schema.Struct({
    screen: Schema.Literals(["title", "race", "pause", "results"]),
    controls: Schema.Boolean,
    muted: Schema.Boolean,
    attempt: Schema.Int,
    best: Schema.NullOr(Schema.Int),
    record: Schema.Boolean
  }),
  input: Menu
})

export interface Services {
  readonly best: number | null
  readonly save: (ticks: number) => Effect.Effect<void>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  readonly raceAudio: (action: "start" | "pause" | "resume" | "stop") => Effect.Effect<void>
  readonly sound: (name: "rush" | "signal" | "impact", rate?: number) => Effect.Effect<void>
}

// Local effects see confirmed commits. Neither the audio device nor the
// player's saved time becomes part of the deterministic race.
export function gameLogic(services: Services) {
  return Game.logic({
    uses: [Scene.optional(Race)],
    init: () => ({
      screen: "title",
      controls: false,
      muted: false,
      attempt: 0,
      best: services.best,
      record: false
    }),
    children: ({ model }) => ({
      race:
        model.screen !== "title" &&
        Session.local(RaceLogic, {
          key: String(model.attempt),
          frozen: model.screen !== "race"
        })
    }),
    on: {
      Confirm: $ => {
        if ($.model.controls) return $.evolve({ controls: false })
        if ($.model.screen === "race") return $
        const resume = $.model.screen === "pause"
        return $.evolve({ screen: "race", attempt: n => (resume ? n : n + 1), record: false }).run(
          services.raceAudio(resume ? "resume" : "start")
        )
      },
      Pause: $ => {
        if ($.model.controls) return $.evolve({ controls: false })
        switch ($.model.screen) {
          case "title":
            return $
          case "results":
            return $.evolve({ screen: "title" })
          case "pause":
            return $.evolve({ screen: "race" }).run(services.raceAudio("resume"))
          case "race":
            return $.evolve({ screen: "pause" }).run(services.raceAudio("pause"))
        }
      },
      Restart: $ =>
        $.model.screen === "title" || $.model.controls
          ? $
          : $.evolve({ screen: "race", attempt: n => n + 1, record: false }).run(services.raceAudio("start")),
      Leave: $ => $.evolve({ screen: "title", controls: false }).run(services.raceAudio("stop")),
      Controls: $ => ($.model.screen === "race" ? $ : $.evolve({ controls: value => !value })),
      Sound: $ => $.evolve({ muted: !$.model.muted }).run(services.mute(!$.model.muted)),
      Fullscreen: $ => $,
      Race: {
        Boosted: $ => $.run(services.sound("rush")),
        Impact: $ => $.run(services.sound("impact")),
        Countdown: ($, { seconds }) => $.run(services.sound("signal", seconds === 0 ? 1.5 : 1)),
        Finished: ($, { ticks }) => {
          const record = $.model.best === null || ticks < $.model.best
          const end = $.evolve({ screen: "results", record })
            .run(services.raceAudio("stop"))
            .run(services.sound("signal", 1.5))
          return record ? end.evolve({ best: ticks }).run(services.save(ticks)) : end
        }
      }
    }
  })
}
