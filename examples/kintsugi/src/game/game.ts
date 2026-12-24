import { Input, Scene, Session } from "arcadekit"
import { Schema, type Effect } from "effect"
import { Duel, DuelLogic } from "../fight/duel.ts"
import { TheatreLogic } from "../view/theatre.ts"
import { Level, Look, type DuelProps, type Impact } from "../fight/model.ts"

export const Mode = Schema.Literals(["cpu", "versus", "training", "link"])
export type Mode = typeof Mode.Type
export const Picture = Schema.Literals(["auto", "low", "medium", "high", "ultra"])
export type Picture = typeof Picture.Type

/** Settings that outlive a visit. */
export const Settings = Schema.Struct({
  music: Schema.Int,
  sounds: Schema.Int,
  muted: Schema.Boolean,
  picture: Picture,
  /** Camera shake and flashes, for people who would rather not. */
  shake: Schema.Boolean,
  flashes: Schema.Boolean
})
export type Settings = typeof Settings.Type
export const defaults: Settings = { music: 7, sounds: 9, muted: false, picture: "auto", shake: true, flashes: true }

export const Menu = Input.actions("Menu", {
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Back: Input.button([Input.key("Escape"), Input.pad("Start")]),
  Sound: Input.button([Input.key("KeyM")]),
  Open: Input.choice({ mode: Mode }),
  Pick: Input.choice({ seat: Look, look: Look }),
  Grade: Input.choice({ level: Level }),
  Panel: Input.choice({ panel: Schema.NullOr(Schema.Literals(["help", "settings"])) }),
  Change: Input.choice({ settings: Settings }),
  Boxes: Input.button([Input.key("KeyB")]),
  /** One-way delay of the pretend network, in ticks. */
  Delay: Input.choice({ ticks: Schema.Int }),
  Rematch: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Leave: Input.button(),
  Photo: Input.button([Input.key("KeyP"), Input.pad("Select")])
})

export const GameModel = Schema.Struct({
  /** `title` and `setup` show two CPU fighters behind the menu. */
  screen: Schema.Literals(["title", "setup", "duel", "pause", "photo", "results"]),
  mode: Mode,
  panel: Schema.NullOr(Schema.Literals(["help", "settings"])),
  looks: Schema.Tuple([Look, Look]),
  level: Level,
  /** Counts matches, so a rematch is a new session. */
  attempt: Schema.Int,
  settings: Settings,
  /** Draw hit boxes and frame data. */
  boxes: Schema.Boolean,
  delay: Schema.Int,
  winner: Schema.Literals([-1, 0, 1]),
  /** The newest impact that has been heard. */
  heard: Schema.Int,
  wins: Schema.Int,
  streak: Schema.Int
})
export type GameModel = typeof GameModel.Type

export const Game = Scene.local({ name: "Kintsugi", model: GameModel, input: Menu })

/** What the game needs from the page. Tests pass silent ones. */
export interface Services {
  readonly settings: Settings
  readonly wins: number
  readonly save: (settings: Settings, wins: number) => Effect.Effect<void>
  /** Set the volume of the buses. */
  readonly mix: (settings: Settings) => Effect.Effect<void>
  readonly music: (track: "title" | "duel" | "quiet" | "silence") => Effect.Effect<void>
  /** Play what was struck, panned to where it happened. */
  readonly strike: (impact: Impact, looks: readonly [0 | 1, 0 | 1]) => Effect.Effect<void>
  readonly call: (cue: "select" | "confirm" | "back" | "round" | "fight" | "broken" | "victory") => Effect.Effect<void>
}

const settled = (model: GameModel) => model.screen === "title" || model.screen === "setup"
/** The match a model asks for. The one behind the menu is played by two CPUs. */
export function duelProps(model: GameModel): DuelProps {
  if (settled(model)) return { looks: [0, 1], cpu: [2, 2], training: false, quick: true }
  const { mode, looks, level } = model
  return {
    looks,
    cpu: [null, mode === "cpu" ? level : null],
    training: mode === "training",
    quick: mode === "training" || mode === "link"
  }
}

export function gameLogic(services: Services) {
  return Game.logic({
    uses: [Scene.optional(Duel)],
    init: () => ({
      screen: "title", mode: "cpu", panel: null, looks: [0, 1], level: 1, attempt: 0, settings: services.settings,
      boxes: false, delay: 4, winner: -1, heard: 0, wins: services.wins, streak: 0
    }),
    children: ({ model }) => ({
      theatre: Scene.child(TheatreLogic, {
        props: { screen: model.screen, boxes: model.boxes, shake: model.settings.shake, flashes: model.settings.flashes }
      }),
      duel: Session.local(DuelLogic, {
        key: settled(model) ? "title" : String(model.attempt),
        props: duelProps(model),
        seats: 2,
        frozen: model.screen === "pause" || model.screen === "photo"
      })
    }),
    on: {
      Confirm($) {
        const { model } = $
        if (model.panel) return $.evolve({ panel: null })
        switch (model.screen) {
          case "title":
            return $.evolve({ screen: "setup", mode: "cpu" }).run(services.call("confirm"))
          case "setup":
          case "results":
            return start($)
          case "pause":
          case "photo":
            return $.evolve({ screen: "duel" }).run(services.music("duel"))
          case "duel":
            return $
          default:
            return model.screen satisfies never
        }
      },
      Back($) {
        const { model } = $
        if (model.panel) return $.evolve({ panel: null }).run(services.call("back"))
        switch (model.screen) {
          case "title":
            return $
          case "duel":
            return $.evolve({ screen: "pause" }).run(services.music("quiet"))
          case "pause":
            return $.evolve({ screen: "duel" }).run(services.music("duel"))
          case "photo":
            return $.evolve({ screen: "pause" })
          case "setup":
          case "results":
            return $.evolve({ screen: "title", heard: 0 }).run(services.call("back")).run(services.music("title"))
          default:
            return model.screen satisfies never
        }
      },
      Open: ($, { mode }) => $.evolve({ mode, screen: "setup", panel: null }).run(services.call("confirm")),
      Pick: ($, { seat, look }) =>
        $.evolve({ looks: ([a, b]) => seat === 0 ? [look, b] as const : [a, look] as const }).run(services.call("select")),
      Grade: ($, { level }) => $.evolve({ level }).run(services.call("select")),
      Panel: ($, { panel }) => $.evolve({ panel }).run(services.call(panel ? "confirm" : "back")),
      Change: ($, { settings }) =>
        $.evolve({ settings }).run(services.mix(settings)).run(services.save(settings, $.model.wins)),
      Sound($) {
        const settings = { ...$.model.settings, muted: !$.model.settings.muted }
        return $.evolve({ settings }).run(services.mix(settings)).run(services.save(settings, $.model.wins))
      },
      Boxes: $ => $.evolve({ boxes: on => !on }),
      Delay: ($, { ticks }) => $.evolve({ delay: Math.max(0, Math.min(15, ticks)) }),
      Rematch: $ => $.model.screen === "results" || $.model.screen === "pause" ? start($) : $,
      Leave: $ => $.evolve({ screen: "title", panel: null, heard: 0 }).run(services.music("title")),
      Photo($) {
        if ($.model.screen === "duel") return $.evolve({ screen: "photo" }).run(services.music("quiet"))
        return $.model.screen === "pause" || $.model.screen === "photo"
          ? $.evolve({ screen: screen => screen === "photo" ? "duel" : "photo" })
          : $
      },
      Duel: {
        RoundWon: $ => settled($.model) ? $ : $.run(services.call("broken")),
        MatchWon($, { winner }) {
          const { model } = $
          if (model.screen !== "duel") return $
          const won = winner === 0 && (model.mode === "cpu" || model.mode === "link")
          const wins = model.wins + Number(won)
          return $.evolve({ screen: "results", winner, wins, streak: won ? model.streak + 1 : 0 })
            .run(services.call("victory")).run(services.save(model.settings, wins))
        }
      }
    },
    // Sounds come from what the session has confirmed, so a rollback never plays a hit that did not happen.
    step($) {
      const duel = $.get(Duel)
      if (!duel || settled($.model)) return $
      let next = $.evolve({})
      let heard = $.model.heard
      for (const impact of duel.impacts) {
        if (impact.id <= $.model.heard) continue
        heard = Math.max(heard, impact.id)
        next = next.run(services.strike(impact, [duel.fighters[0].look, duel.fighters[1].look]))
      }
      if (duel.phase === "ready" && duel.phaseTick === 1) next = next.run(services.call("round"))
      if (duel.phase === "fight" && duel.phaseTick === 1) next = next.run(services.call("fight"))
      return heard === $.model.heard ? next : next.evolve({ heard })
    }
  })

  type Turn = Parameters<NonNullable<Parameters<typeof Game.logic>[0]["on"]>["Confirm"] & {}>[0]
  function start($: Turn) {
    return $.evolve({ screen: "duel", attempt: n => n + 1, winner: -1, heard: 0, panel: null })
      .run(services.call("confirm")).run(services.music("duel"))
  }
}
