/**
 * Starfall: a star rises on a timer, and the player has one period to catch it.
 *
 * The scheduling lives in `init`, which is where a scene that must act from the moment it exists says so, and each
 * `Rise` sets the next one. The sky is its own scene because it draws from its own random stream: repainting it can
 * never move the stars, however late the message that repaints it arrives.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"

export const period = 36
export const rounds = 12
export const cells = 12

class Painted extends Event.make("Painted", { palette: Schema.Int }) {}
export class Paint extends Message.player("Paint") {}

/** The colour of the night. It is the one thing a player can change between stars, and it changes nothing else. */
export const Sky = Scene.simulation({
  name: "Sky",
  model: Schema.Struct({ palette: Schema.Int }),
  messages: [Paint],
  events: [Painted]
})
export const SkyLogic = Sky.logic({
  init: () => ({ palette: 0 }),
  update: {
    Paint: $ => {
      const palette = ($.model.palette + 1 + Math.floor($.random() * 3)) % 4
      return $.set({ palette }).emit(new Painted({ palette }))
    }
  }
})

const model = Schema.Struct({
  round: Schema.Int, star: Schema.Int, score: Schema.Int, sky: Schema.Int, finished: Schema.Boolean
})
export type Model = typeof model.Type

class Appeared extends Event.make("Appeared") {}
class Caught extends Event.make("Caught") {}
class Miss extends Event.make("Miss") {}
class Finished extends Event.make("Finished") {}
class Rise extends Message.make("Rise") {}
class Dawn extends Message.make("Dawn") {}
export class Catch extends Message.player("Catch", { input: { cell: Schema.Int } }) {}

export const Starfall = Scene.simulation({
  name: "Starfall",
  model,
  messages: [Rise, Dawn, Catch],
  events: [Appeared, Caught, Miss, Finished],
  shares: ({ model }) => model
})
export const StarfallLogic = Starfall.logic({
  uses: [Sky],
  children: () => ({ sky: Scene.child(SkyLogic) }),
  init: $ => {
    $.after("stars", period, new Rise())
    $.after("dawn", period * rounds, new Dawn())
    return { round: 1, star: Math.floor($.random() * cells), score: 0, sky: 0, finished: false }
  },
  on: { Sky: { Painted: ($, { palette }) => $.evolve({ sky: palette }) } },
  update: {
    Rise: $ => {
      const round = $.model.round + 1
      const star = Math.floor($.random() * cells)
      // The last round has no star after it, so that round simply does not set the timer again.
      return (round === rounds ? $ : $.after("stars", period, new Rise()))
        .evolve({ round, star }).emit(new Appeared())
    },
    Dawn: $ => $.evolve({ finished: true, star: -1 }).emit(new Finished()),
    Catch: ($, { cell }) =>
      $.model.star >= 0 && $.model.star === cell
        ? $.evolve({ score: n => n + 1, star: -1 }).emit(new Caught())
        : $.emit(new Miss())
  }
})

/** The letter under each tile, in the order the grid reads. */
export const letters = "qwerasdfzxcv"

export const Keys = Actions.actions("starfall", {
  q: Actions.button([Actions.key("KeyQ")]),
  w: Actions.button([Actions.key("KeyW")]),
  e: Actions.button([Actions.key("KeyE")]),
  r: Actions.button([Actions.key("KeyR")]),
  a: Actions.button([Actions.key("KeyA")]),
  s: Actions.button([Actions.key("KeyS")]),
  d: Actions.button([Actions.key("KeyD")]),
  f: Actions.button([Actions.key("KeyF")]),
  z: Actions.button([Actions.key("KeyZ")]),
  x: Actions.button([Actions.key("KeyX")]),
  c: Actions.button([Actions.key("KeyC")]),
  v: Actions.button([Actions.key("KeyV")]),
  pause: Actions.button([Actions.key("Escape")])
})

export class Go extends Message.make("Go") {}
export class Halt extends Message.make("Halt") {}

const shell = Schema.Struct({ game: Schema.Int, running: Schema.Boolean, played: Schema.Boolean })
export type Shell = typeof shell.Type

/** The page around the game: which run is on, and whether its clock is turning. */
export const Night = Scene.local({ name: "Night", model: shell, messages: [Go, Halt], input: Keys })
export const NightLogic = Night.logic({
  uses: [Scene.optional(Starfall)],
  children: ({ model }) => ({
    game: Session.local(StarfallLogic, { key: String(model.game), frozen: !model.running })
  }),
  init: () => ({ game: 0, running: false, played: false }),
  on: { Starfall: { Finished: $ => $.evolve({ running: false }) } },
  update: {
    // Playing again after dawn is a new run, which is a new session of the same logic.
    Go: $ =>
      $.set({
        game: $.get(Starfall)?.finished === true ? $.model.game + 1 : $.model.game, running: true, played: true
      }),
    Halt: $ => $.evolve({ running: false })
  },
  press: {
    q: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 0 })) : $,
    w: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 1 })) : $,
    e: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 2 })) : $,
    r: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 3 })) : $,
    a: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 4 })) : $,
    s: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 5 })) : $,
    d: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 6 })) : $,
    f: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 7 })) : $,
    z: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 8 })) : $,
    x: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 9 })) : $,
    c: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 10 })) : $,
    v: $ => $.model.running ? $.send(Starfall, new Catch({ cell: 11 })) : $,
    pause: $ => $.evolve({ running: false })
  }
})

/** The one button that repaints the sky, drawn by the scene that owns the colour. */
export const SkyView = Screen.scene(SkyLogic).make({
  view: h => h.button.attrs({ id: "sky" }).on("click", new Paint()).children("✧ Change sky")
})

export const StarfallView = Screen.scene(StarfallLogic).make({
  view: (h, seen) => {
    const star = () => h.svg.attrs({ viewBox: "0 0 100 100", "aria-hidden": "true" }).children(
      h.path.attrs({
        fill: "#ffb732",
        d: "M43 12Q50 2 57 12L68 34L92 39Q101 43 94 52L77 69L79 90Q78 100 67 95L50 86L28 96Q18 98 20 86L23 66L5 49Q0 39"
          + " 10 37L33 33Z"
      }),
      h.path.attrs({
        fill: "#fff093",
        d: "M44 9Q50 1 56 10L68 33L91 37Q100 40 93 48L75 65L78 84Q78 92 68 87L50 78L28 89Q19 92 22 82L25 63L7 46Q1 38"
          + " 13 36L34 32Z"
      }),
      h.path.attrs({
        d: "M39 47v6M60 47v6M46 56q4 6 8 0",
        stroke: "#5c3a41", "stroke-width": "4", "stroke-linecap": "round", fill: "none"
      }),
      h.path.attrs({ fill: "#fff", d: "M25 29l3 10 10 3-10 3-3 10-3-10-10-3 10-3z" })
    )
    const tile = (at: number) =>
      h.button.key(String(at))
        .attrs({
          class: seen.star === at ? "tile lit" : "tile",
          "aria-label": (seen.star === at ? "Star " : "Sky ") + (at + 1)
        })
        .on("click", new Catch({ cell: at }))
        .children(star(), h.kbd(letters[at]!.toUpperCase()))
    return h.div.attrs({ class: "panel" }).children(
      h.div.attrs({ class: "scores" }).children(
        h.text("Caught "),
        h.b.attrs({ id: "score" }).children(String(seen.score)),
        h.span(h.text("Star "), h.b.attrs({ id: "round" }).children(seen.round + " / " + rounds))
      ),
      // The meter sweeps through one period, which is how long the star that is up has left.
      h.div.attrs({ class: "line" }).children(
        h.div.attrs({ id: "meter", style: "width:" + (1 - h.tick % period / period) * 100 + "%" })
      ),
      h.div.attrs({ class: "board" }).children(...Array.from({ length: cells }, (_, at) => tile(at))),
      h.footer(h.children.sky(SkyView), h.p("Same stars in every sky"))
    )
  }
})

export const NightView = Screen.scene(NightLogic).make({
  view: (h, seen) => {
    const game = h.get(Starfall)
    const over = game?.finished === true
    const title = over ? game.score + " of " + rounds + " stars" : seen.played ? "Paused" : "Catch the stars"
    return h.div.attrs({ class: "night", "data-sky": String(game?.sky ?? 0) }).children(
      h.main(
        h.header(
          h.h1("Starfall"),
          h.button.attrs({ id: "pause" }).disabled(!seen.running).on("click", new Halt()).children("Pause")
        ),
        h.section(
          h.div.attrs({ class: "stage" }).children(
            h.children.game(StarfallView),
            h.div.attrs({ id: "veil", ...(seen.running && { hidden: "" }) }).children(
              h.h2.attrs({ id: "title" }).children(title),
              h.p("Tap a glowing star or press its letter."),
              h.button.attrs({ id: "go" }).on("click", new Go()).children(
                over ? "Play again" : seen.played ? "Resume" : "Start"
              )
            )
          )
        )
      )
    )
  }
})
