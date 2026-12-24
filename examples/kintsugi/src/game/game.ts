import { Input, Scene, Session } from "arcadekit"
import type { Effect } from "effect"
import { other } from "../fight/bout.ts"
import { Duelist } from "../fight/controls.ts"
import { Duel, DuelLogic } from "../fight/duel.ts"
import type { DuelProps, DuelState, Impact, Look } from "../fight/model.ts"
import { linkProps, roomOf } from "../net/match.ts"
import { thunderBetween } from "./storm.ts"
import { TheatreLogic } from "./theatre.ts"
import { drilled, undrilled } from "./drill.ts"
import { StickLogic } from "./stick.ts"
import { thumbBindings } from "./thumbs.ts"
import {
  blank, focused, GameModel, longestDelay, Menu, neighbour, type Settings, type Tally, usualDelay
} from "./menu.ts"

export { defaults, Menu, Settings } from "./menu.ts"

export const Game = Scene.local({
  name: "Kintsugi", model: GameModel, input: Menu,
  shares: ({ model: { boxes, drill, mode, screen, touch } }) => ({ boxes, drill, mode, screen, touch })
})

/** Keeps the controls from the fighters while it is mounted. The match in the lab goes on behind its menus. */
const Curtain = Scene.local({ name: "Curtain", captures: [Duelist] })
const CurtainLogic = Curtain.logic({})

/** What the game needs from the page. Tests pass silent ones. */
export interface Services {
  /** What the last visit left, and the two ways to add to it. */
  readonly settings: Settings
  readonly wins: number
  readonly save: (settings: Settings) => Effect.Effect<void>
  readonly win: Effect.Effect<void>
  /** Another number is another run of luck for the machine. */
  readonly seed: number
  /** Set the volume of the buses. */
  readonly mix: (settings: Settings) => Effect.Effect<void>
  readonly music: (track: "title" | "duel" | "quiet") => Effect.Effect<void>
  /** Play what was struck, panned to where it happened. */
  readonly strike: (impact: Impact, looks: readonly [Look, Look]) => Effect.Effect<void>
  readonly call: (cue: "select" | "confirm" | "back" | "round" | "fight" | "broken" | "victory") => Effect.Effect<void>
  /** Every confirmed tick of a match, for the sounds between the blows and the heat of the music. */
  readonly watch: (duel: DuelState) => Effect.Effect<void>
  /** Lightning of this power, 0 to 1, has struck. The thunder follows a moment later. */
  readonly thunder: (power: number) => Effect.Effect<void>
  /** Slow the pretend network down to this many ticks each way. */
  readonly slow: (ticks: number) => Effect.Effect<void>
}

const settled = (model: GameModel) => model.screen === "title" || model.screen === "setup"
/** The match a model asks for. The one behind the menu is played by two CPUs. */
function duelProps(model: GameModel): DuelProps {
  if (settled(model)) return { looks: [0, 1], cpu: [2, 2], training: false, quick: true }
  const { mode, looks, level } = model
  return {
    looks,
    cpu: [null, mode === "cpu" ? level : null],
    training: mode === "training",
    quick: mode === "training"
  }
}

/** Names the match on the lake. Another name is another match. */
const matchOf = (model: GameModel) => (settled(model) ? "title" : "") + model.attempt

const unheard: GameModel["heard"] = { tick: -1, impact: 0, phase: "" }

/** Add what the newest impacts and the running combo say about a seat. */
function count(tally: Tally, seat: Look, duel: DuelState, fresh: readonly Impact[]): Tally {
  const mine = fresh.filter(impact => impact.by === seat)
  const of = (...kinds: readonly Impact["kind"][]) => mine.filter(impact => kinds.includes(impact.kind)).length
  const rival = duel.fighters[other(seat)]
  return {
    // The catch of a throw does nothing yet. What lands is the slam after it, a heavy blow.
    hits: tally.hits + of("hit", "heavy"),
    parries: tally.parries + of("parry"),
    throws: tally.throws + of("throw"),
    mends: tally.mends + of("mend"),
    combo: Math.max(tally.combo, rival.combo),
    damage: Math.max(tally.damage, rival.comboDamage)
  }
}

/** What a handler is given, for the steps that several of them share. */
type Turn = Scene.Context<typeof Game extends Scene.Contract<infer S> ? S : never, readonly []>

export function gameLogic(services: Services) {
  return Game.logic({
    uses: [Scene.optional(Duel), Input.Bindings],
    init: () => ({
      screen: "title", mode: "cpu", panel: null, page: 0, at: "", looks: [0, 1], level: 1,
      attempt: 0, settings: services.settings, boxes: false, delay: usualDelay, behind: "duel", winner: -1,
      covered: true, heard: unheard, tally: [blank, blank], drill: undrilled, touch: false, wins: services.wins,
      streak: 0
    }),
    children: ({ model, players }) => ({
      sticks: players.map(key => Scene.child(StickLogic, { key })),
      curtain: model.covered && Scene.child(CurtainLogic),
      theatre: Scene.child(TheatreLogic, {
        props: {
          match: matchOf(model), screen: model.screen, shake: model.settings.shake,
          flashes: model.settings.flashes
        }
      }),
      // The same rules behind another session: here this machine predicts, and rolls back when it guessed wrong. The
      // far end has a clock of its own, so nothing here can stop the match.
      duel: model.mode === "link" && !settled(model) ? Session.online(DuelLogic, {
        key: matchOf(model), room: roomOf(model.attempt, model.looks), props: linkProps(model.looks), seats: 2
      }) : Session.local(DuelLogic, {
        key: matchOf(model),
        seed: services.seed + model.attempt,
        props: duelProps(model),
        seats: 2,
        frozen: model.screen === "pause" || model.screen === "photo"
      })
    }),
    on: {
      Up: $ => move($, neighbour($.model, -1, 0)),
      Down: $ => move($, neighbour($.model, 1, 0)),
      Left: $ => turn($, $.seat, -1),
      Right: $ => turn($, $.seat, 1),
      Point: ($, { id }) => $.evolve({ at: id }),
      Confirm($) {
        if ($.model.screen === "photo") return back($)
        const item = focused($.model)
        return item ? $.press(item.press) : $
      },
      Back: back,
      Cancel: $ => $.model.screen === "duel" && !$.model.panel ? $ : back($),
      Open: ($, { mode }) =>
        $.evolve({ mode, screen: "setup", panel: null, at: "", boxes: mode === "training" })
          .run(services.call("confirm")),
      Pick: ($, { seat, look }) =>
        $.evolve({ looks: ([a, b]) => seat === 0 ? [look, b] as const : [a, look] as const })
          .run(services.call("select")),
      Grade: ($, { level }) => $.evolve({ level }).run(services.call("select")),
      Panel: ($, { panel }) =>
        // Closing a panel puts the focus back on the item that opened it.
        $.evolve({ panel, page: 0, at: panel ? "" : $.model.panel ?? "" })
          .run(services.call(panel ? "confirm" : "back")),
      Page: ($, { page }) => $.evolve({ page, at: "page" + page }).run(services.call("select")),
      Change: ($, { settings }) => keep($, settings).run(services.call("select")),
      Sound: $ => keep($, { ...$.model.settings, muted: !$.model.settings.muted }),
      Boxes: $ => $.model.mode === "training" || $.model.mode === "link" ? $.evolve({ boxes: on => !on }) : $,
      Delay($, { ticks }) {
        const delay = Math.max(0, Math.min(longestDelay, ticks))
        return $.evolve({ delay }).run(services.slow(delay)).run(services.call("select"))
      },
      Begin: $ => $.model.screen === "setup" ? begin($) : $,
      Rematch($) {
        const { mode, panel, screen } = $.model
        if (panel) return $
        const free = mode === "training" || mode === "link" && !$.get(Duel)
        return screen === "results" || screen === "pause" || screen === "duel" && free ? begin($) : $
      },
      Setup: $ => $.evolve({ screen: "setup", at: "" }).run(services.call("confirm")).run(services.music("title")),
      Leave: $ =>
        $.evolve({ screen: "title", panel: null, at: $.model.mode })
          .run(services.call("back")).run(services.music("title")),
      Touch: $ => $.model.touch ? $ : thumbBindings.reduce(
        (all, binding) => all.send(Input.Bindings, new Input.Rebind({ seat: 0, binding })), $.evolve({ touch: true })
      ),
      Mouse: $ => $.model.touch
        ? $.evolve({ touch: false }).send(Input.Bindings, new Input.ResetBindings({ seat: 0 })) : $,
      Photo($) {
        const { behind, panel, screen } = $.model
        if (panel || settled($.model)) return $
        if (screen === "photo")
          return $.evolve({ screen: behind }).run(services.music(behind === "duel" ? "duel" : "quiet"))
        return $.evolve({ screen: "photo", behind: screen }).run(services.music("quiet"))
      },
      Duel: {
        RoundWon: $ => settled($.model) ? $ : $.run(services.call("broken")),
        MatchWon($, { winner }) {
          const { model } = $
          // There is always a fight behind the menu.
          if (settled(model)) return $.evolve({ attempt: n => n + 1 })
          const over = $.evolve({ screen: "results", panel: null, at: "", winner }).run(services.call("victory"))
          if (model.mode !== "cpu") return over
          if (winner !== 0) return over.evolve({ streak: 0 })
          return over.evolve({ wins: n => n + 1, streak: n => n + 1 }).run(services.win)
        }
      }
    },
    step($) {
      const { input, model } = $
      // On a pad, the button that closes a menu is also an attack. It has to be let go before the fighters listen.
      const covered = model.screen !== "duel" || model.covered && (input.Confirm || input.Cancel)
      const seen = covered === model.covered ? $ : $.evolve({ covered })
      // Sounds come from what the session has confirmed, so a rollback never plays a hit that did not happen.
      const duel = $.get(Duel)
      if (!duel || duel.tick === model.heard.tick) return seen
      // Time that runs backwards belongs to another match.
      const again = duel.tick < model.heard.tick
      const heard = again ? unheard : model.heard
      const fresh = duel.impacts.filter(impact => impact.id > heard.impact)
      const [a, b] = again ? [blank, blank] as const : model.tally
      const next = seen.evolve({
        heard: {
          tick: duel.tick, impact: Math.max(heard.impact, ...fresh.map(impact => impact.id)), phase: duel.phase
        },
        tally: [count(a, 0, duel, fresh), count(b, 1, duel, fresh)],
        drill: model.boxes ? drilled(again ? undrilled : model.drill, duel) : undrilled
      })
      if (settled(model)) return next
      const looks = [duel.fighters[0].look, duel.fighters[1].look] as const
      const struck = fresh.reduce((all, impact) => all.run(services.strike(impact, looks)), next).run(services.watch(duel))
      const power = again ? 0 : thunderBetween(heard.tick, duel)
      const rumbled = power > 0 ? struck.run(services.thunder(power)) : struck
      if (duel.phase === heard.phase || duel.phase !== "ready" && duel.phase !== "fight") return rumbled
      return rumbled.run(services.call(duel.phase === "ready" ? "round" : "fight"))
    }
  })

  function begin($: Turn) {
    return $.evolve({ screen: "duel", attempt: n => n + 1, winner: -1, panel: null, at: "" })
      .run(services.call("confirm")).run(services.music("duel"))
  }
  function keep($: Turn, settings: Settings) {
    return $.evolve({ settings }).run(services.mix(settings)).run(services.save(settings))
  }
  function move($: Turn, at: string) {
    const item = focused($.model)
    return !item || at === item.id ? $ : $.evolve({ at }).run(services.call("select"))
  }
  function turn($: Turn, seat: number, by: 1 | -1) {
    const { model } = $
    const item = focused(model)
    if (model.screen === "setup" && !model.panel) {
      // The second player has eyes for one thing only, and until there is something else to turn, so has the first.
      const mine = model.mode === "versus" && seat === 1 ? 1 : 0
      if (mine === 1 || !item?.turn) return $.press(Menu.Pick({ seat: mine, look: model.looks[mine] === 0 ? 1 : 0 }))
    }
    return item?.turn ? $.press(item.turn(by)) : move($, neighbour(model, 0, by))
  }
  function back($: Turn) {
    const { model } = $
    if (model.panel) return $.press(Menu.Panel({ panel: null }))
    switch (model.screen) {
      case "title":
        return $
      case "duel":
        return $.evolve({ screen: "pause", at: "" }).run(services.music("quiet"))
      case "pause":
        return $.evolve({ screen: "duel" }).run(services.music("duel"))
      case "photo":
        return $.press(Menu.Photo)
      case "setup":
        return $.evolve({ screen: "title", at: model.mode }).run(services.call("back"))
      case "results":
        return $.press(Menu.Leave)
      default:
        return model.screen satisfies never
    }
  }
}
