/**
 * Rally Bay on the scene tree: a court every peer runs, one paddle per member of the match, and a page that joins it.
 *
 * The court is a `Scene.simulation`, so this one file serves the authority behind a WebSocket and the client in the
 * page. A paddle is keyed by `Player.Id`, which is how each member's own controls reach its own paddle; a side the
 * room has given nobody is played by the court itself.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"

/**
 * The room both ends name. A kernel session takes the match id from the room its tree asked for, so the page and the
 * server have to agree on it: the signature tells two builds apart, not the name.
 */
export const room = "bay"

/** The playfield inside the surface, in fractions of it, so a finger dragged over the court aims a paddle. */
const field = { x: 60 / 920, y: 45 / 490, width: 800 / 920, height: 400 / 490 }

export const Pad = Actions.actions("rally", {
  aim: Actions.axis([
    Actions.pointer("y", { zone: field }),
    Actions.keys("ArrowUp", "ArrowDown"),
    Actions.keys("KeyW", "KeyS"),
    Actions.padAxis("LeftY")
  ], { steps: 127 }),
  /** A control is in hand. While none is, the court plays this side. */
  hold: Actions.button([
    Actions.press({ zone: field }), Actions.key("ArrowUp"), Actions.key("ArrowDown"),
    Actions.key("KeyW"), Actions.key("KeyS")
  ]),
  serve: Actions.button([Actions.key("Space"), Actions.pad("South")])
})

export class Nudge extends Message.player("Nudge", { input: { by: Schema.Int } }) {}
export class Serve extends Message.player("Serve") {}
export class Served extends Event.make("Served", { by: Player.Id }) {}

const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(n, limit))
/** How far from the middle a paddle reaches. */
const reach = 152

export const Paddle = Scene.simulation({
  name: "Paddle",
  key: Player.Id,
  props: Schema.Struct({ side: Schema.Literals(["coral", "blue"]) }),
  model: Schema.Struct({ target: Schema.Int }),
  messages: [Nudge],
  input: { aim: Pad.aim, hold: Pad.hold },
  shares: ({ model, props }) => ({ side: props.side, target: model.target })
})

/** A paddle holds where its own player wants to be. The court moves it, so one set of rules meets the ball. */
export const PaddleLogic = Paddle.logic({
  init: () => ({ target: 200 }),
  update: { Nudge: ($, { by }) => $.evolve({ target: y => 200 + clamp(y - 200 + by, reach) }) },
  step: $ => ($.input.hold ? $.evolve({ target: 200 + Math.round($.input.aim * reach) }) : $)
})

const bat = Schema.Struct({ y: Schema.Int, score: Schema.Int })
const ball = Schema.Struct({
  coral: bat, blue: bat, playing: Schema.Boolean, serveAt: Schema.Int, tick: Schema.Int,
  x: Schema.Int, y: Schema.Int, dx: Schema.Int, dy: Schema.Int, rally: Schema.Int
})
export type Model = typeof ball.Type
const idle = { playing: false, x: 400, y: 200, dx: 0, dy: 0, rally: 0 }

/** A serve clears the scores and puts the ball in play ten ticks later, whoever asked for it. */
const opened = (m: Model, tick: number): Model => ({
  ...m, ...idle, playing: true, serveAt: tick + 10,
  coral: { ...m.coral, score: 0 }, blue: { ...m.blue, score: 0 }
})

export const Court = Scene.simulation({
  name: "RallyBay",
  model: ball,
  messages: [Serve],
  events: [Served],
  input: { serve: Pad.serve },
  shares: ({ model }) => model
})

export const CourtLogic = Court.logic({
  uses: [Paddle],
  // Slot zero plays coral. A member the room has not admitted has no paddle, and the court plays that side.
  children: ({ players }) => ({
    paddles: players.map((key, slot) =>
      Scene.child(PaddleLogic, { key, props: { side: slot === 0 ? "coral" as const : "blue" as const } }))
  }),
  init: () => ({ coral: { y: 200, score: 0 }, blue: { y: 200, score: 0 }, serveAt: 0, tick: 0, ...idle }),
  update: {
    Serve: $ => $.model.playing ? $ : $.set(opened($.model, $.tick)).emit(new Served({ by: $.player }))
  },
  press: {
    serve: $ => $.model.playing ? $ : $.set(opened($.model, $.tick)).emit(new Served({ by: $.player }))
  },
  step($) {
    // The court carries its own tick, so a page can show the clock it runs on and two peers can be compared by eye.
    const m = { ...$.model, tick: $.tick }
    const paddles = [...$.all(Paddle).values()]
    // A side its member plays follows that member's paddle; one nobody plays drifts after the ball, and slower.
    const move = (at: typeof bat.Type, which: "coral" | "blue") => {
      const played = paddles.find(paddle => paddle.side === which)
      const goal = played ? played.target : 200 + clamp(m.y - 200, reach)
      return { ...at, y: at.y + clamp(goal - at.y, played ? 20 : 7) }
    }
    const coral = move(m.coral, "coral")
    const blue = move(m.blue, "blue")
    // Nobody is in the match, so the rally stops and the court waits for the next serve.
    if (!m.playing || paddles.length === 0) return $.set({ ...m, coral, blue, ...idle })
    if ($.tick < m.serveAt) return $.set({ ...m, coral, blue })
    if ($.tick === m.serveAt) {
      const dx = (coral.score + blue.score) % 2 ? -12 : 12
      const dy = Math.round($.random() * 6) + 3
      return $.set({ ...m, coral, blue, dx, dy: $.random() < .5 ? dy : -dy })
    }
    let { dx, dy, rally } = m
    let x = m.x + dx, y = m.y + dy
    if (y < 10 || y > 390) {
      y = y < 10 ? 20 - y : 780 - y
      dy = -dy
    }
    const left = dx < 0
    const offset = y - (left ? coral.y : blue.y)
    if (Math.abs(offset) <= 55 && (left ? m.x > 58 && x <= 58 : m.x < 742 && x >= 742)) {
      x = left ? 58 : 742
      dx = (left ? 1 : -1) * Math.min(22, Math.abs(dx) + 1)
      dy = clamp(Math.round(offset / 4) + Math.sign(dy) * 2, 14)
      rally++
    }
    if (x < 0 || x > 800) {
      const score = (left ? blue.score : coral.score) + 1
      return $.set({
        ...m, ...idle, playing: score < 5, serveAt: $.tick + 30,
        coral: left ? coral : { ...coral, score }, blue: left ? { ...blue, score } : blue
      })
    }
    return $.set({ ...m, coral, blue, x, y, dx, dy, rally })
  }
})
