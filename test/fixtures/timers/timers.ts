/**
 * Starfall: a star rises on a timer, and the player has one period to catch it.
 *
 * The scheduling lives in `init`, which is where a scene that must act from the moment it exists says so, and each
 * `Rise` sets the next one. The sky is its own scene because it draws from its own random stream: repainting it can
 * never move the stars, however late the message that repaints it arrives.
 */
import { Schema } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

export const period = 36
export const rounds = 12
export const cells = 12

/** What a player does to the night itself. */
export const Hand = Input.actions("Hand", {
  Catch: Input.choice({ cell: Schema.Int }),
  Paint: Input.button()
})

class Painted extends Message.make("Painted", { palette: Schema.Int }) {}

/** The colour of the night. It is the one thing a player can change between stars, and it changes nothing else. */
export const Sky = Scene.simulation({
  name: "Sky",
  model: Schema.Struct({ palette: Schema.Int }),
  input: { Paint: Hand.Paint },
  emits: [Painted]
})
export const SkyLogic = Sky.logic({
  init: () => ({ palette: 0 }),
  on: {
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

class Appeared extends Message.make("Appeared") {}
class Caught extends Message.make("Caught") {}
class Miss extends Message.make("Miss") {}
class Finished extends Message.make("Finished") {}
class Rise extends Message.make("Rise") {}
class Dawn extends Message.make("Dawn") {}

export const Starfall = Scene.simulation({
  name: "Starfall",
  model,
  input: { Catch: Hand.Catch },
  accepts: [Rise, Dawn],
  emits: [Appeared, Caught, Miss, Finished],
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
  on: {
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
        : $.emit(new Miss()),
    Sky: { Painted: ($, { palette }) => $.evolve({ sky: palette }) }
  }
})

/** The letter under each tile, in the order the grid reads. */
export const letters = "qwerasdfzxcv"

export const Keys = Input.actions("Starfall", {
  Q: Input.button([Input.key("KeyQ")]),
  W: Input.button([Input.key("KeyW")]),
  E: Input.button([Input.key("KeyE")]),
  R: Input.button([Input.key("KeyR")]),
  A: Input.button([Input.key("KeyA")]),
  S: Input.button([Input.key("KeyS")]),
  D: Input.button([Input.key("KeyD")]),
  F: Input.button([Input.key("KeyF")]),
  Z: Input.button([Input.key("KeyZ")]),
  X: Input.button([Input.key("KeyX")]),
  C: Input.button([Input.key("KeyC")]),
  V: Input.button([Input.key("KeyV")]),
  Go: Input.button(),
  Pause: Input.button([Input.key("Escape")])
})

const shell = Schema.Struct({ game: Schema.Int, running: Schema.Boolean, played: Schema.Boolean })
export type Shell = typeof shell.Type

/** The page around the game: which run is on, and whether its clock is turning. */
export const Night = Scene.local({ name: "Night", model: shell, input: Keys })
export const NightLogic = Night.logic({
  uses: [Scene.optional(Starfall)],
  children: ({ model }) => ({
    game: Session.local(StarfallLogic, { key: String(model.game), frozen: !model.running })
  }),
  init: () => ({ game: 0, running: false, played: false }),
  on: {
    // Playing again after dawn is a new run, which is a new session of the same logic.
    Go: $ =>
      $.set({
        game: $.get(Starfall)?.finished === true ? $.model.game + 1 : $.model.game, running: true, played: true
      }),
    Pause: $ => $.evolve({ running: false }),
    Q: $ => $.model.running ? $.press(Hand.Catch({ cell: 0 })) : $,
    W: $ => $.model.running ? $.press(Hand.Catch({ cell: 1 })) : $,
    E: $ => $.model.running ? $.press(Hand.Catch({ cell: 2 })) : $,
    R: $ => $.model.running ? $.press(Hand.Catch({ cell: 3 })) : $,
    A: $ => $.model.running ? $.press(Hand.Catch({ cell: 4 })) : $,
    S: $ => $.model.running ? $.press(Hand.Catch({ cell: 5 })) : $,
    D: $ => $.model.running ? $.press(Hand.Catch({ cell: 6 })) : $,
    F: $ => $.model.running ? $.press(Hand.Catch({ cell: 7 })) : $,
    Z: $ => $.model.running ? $.press(Hand.Catch({ cell: 8 })) : $,
    X: $ => $.model.running ? $.press(Hand.Catch({ cell: 9 })) : $,
    C: $ => $.model.running ? $.press(Hand.Catch({ cell: 10 })) : $,
    V: $ => $.model.running ? $.press(Hand.Catch({ cell: 11 })) : $,
    Starfall: { Finished: $ => $.evolve({ running: false }) }
  }
})

/** The one button that repaints the sky, drawn by the scene that owns the colour. */
export const SkyView = Browser.scene(SkyLogic).make({
  view: h => h.button.attrs({ id: "sky" }).on("click", Hand.Paint).children("✧ Change sky")
})

export const StarfallView = Browser.scene(StarfallLogic).make({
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
        .on("click", Hand.Catch({ cell: at }))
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

export const NightView = Browser.scene(NightLogic).make({
  view: (h, seen) => {
    const game = h.get(Starfall)
    const over = game?.finished === true
    const title = over ? game.score + " of " + rounds + " stars" : seen.played ? "Paused" : "Catch the stars"
    return h.div.attrs({ class: "night", "data-sky": String(game?.sky ?? 0) }).children(
      h.main(
        h.header(
          h.h1("Starfall"),
          h.button.attrs({ id: "pause" }).disabled(!seen.running).on("click", Keys.Pause).children("Pause")
        ),
        h.section(
          h.div.attrs({ class: "stage" }).children(
            h.children.game(StarfallView),
            h.div.attrs({ id: "veil", ...(seen.running && { hidden: "" }) }).children(
              h.h2.attrs({ id: "title" }).children(title),
              h.p("Tap a glowing star or press its letter."),
              h.button.attrs({ id: "go" }).on("click", Keys.Go).children(
                over ? "Play again" : seen.played ? "Resume" : "Start"
              )
            )
          )
        )
      )
    )
  }
})
