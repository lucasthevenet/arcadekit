/**
 * Starfall: a star rises on a timer, and the player has one period to catch it.
 *
 * The stars of a night are drawn before it starts, while the game is made. So nothing a player does later can move them,
 * however late it arrives: repainting the sky takes the next random numbers of the match, and no star waits for one.
 */
import { Duration, Effect, Option, Random, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

/** Ticks a star stays up. */
export const period = 36
export const rounds = 12
export const cells = 12

/** What a player does to the night itself. */
export const Hand = Input.actions("Hand", {
  Paint: Input.button()
})
export const HandKeys = Input.bind(Hand, { Paint: [] })
export class Catch extends Message.player("Hand.Catch", { cell: Schema.Int }) {}

export class Caught extends Message.make("Caught") {}
export class Miss extends Message.make("Miss") {}
export class Finished extends Message.make("Finished") {}

/** The colour of the night. It is the one thing a player can change between stars, and it changes nothing else. */
export class Sky extends Node.Service<Sky>()("Sky", {
  make: Effect.fnUntraced(function*() {
    const palette = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Hand.Paint), Effect.fnUntraced(function*() {
      const by = yield* Random.nextIntBetween(1, 3)
      yield* palette.update(now => (now + by) % 4)
    }))
    return { palette: palette.get }
  })
}) {}

export class Starfall extends Node.Service<Starfall>()("Starfall", {
  make: Effect.fnUntraced(function*() {
    const stars = yield* Effect.replicateEffect(Random.nextIntBetween(0, cells - 1), rounds)
    const sky = yield* Sky.add("Sky")
    const round = yield* Node.state(1)
    /** The tile of the star that is up. None is, once it is caught and after dawn. */
    const star = yield* Node.state<number | null>(stars[0]!)
    const score = yield* Node.state(0)
    const finished = yield* Node.state(false)

    const stay: Node.Timer = yield* Node.every(Duration.seconds(period / 60), Effect.gen(function*() {
      const before = yield* round.get
      if (before < rounds) {
        yield* round.set(before + 1)
        return yield* star.set(stars[before]!)
      }
      yield* stay.stop
      yield* star.set(null)
      yield* finished.set(true)
      yield* Node.announce(new Finished())
    }))
    yield* Node.connect(Player.anyone.told(Catch), Effect.fnUntraced(function*({ data: { cell } }) {
      if ((yield* star.get) !== cell) return yield* Node.announce(new Miss())
      yield* star.set(null)
      yield* score.update(n => n + 1)
      yield* Node.announce(new Caught())
    }))
    return {
      round: round.get, star: star.get, score: score.get, finished: finished.get, sky: sky.palette,
      /** How much of its time the star that is up has left, from one to zero. */
      left: Effect.map(stay.left, seconds => seconds * 60 / period)
    }
  })
}) {}

export const StarfallGame = Node.simulation(Starfall, {
  input: [Hand], accepts: [Catch], emits: [Caught, Miss, Finished],
  shows: {
    model: Schema.Struct({
      round: Schema.Int, star: Schema.NullOr(Schema.Int), score: Schema.Int, sky: Schema.Int, finished: Schema.Boolean
    }),
    read: ({ round, star, score, sky, finished }) => Effect.all({ round, star, score, sky, finished })
  }
})

/** The letter under each tile, in the order the grid reads. */
export const letters = "qwerasdfzxcv"

export const Keys = Input.actions("Starfall", {
  Q: Input.button(),
  W: Input.button(),
  E: Input.button(),
  R: Input.button(),
  A: Input.button(),
  S: Input.button(),
  D: Input.button(),
  F: Input.button(),
  Z: Input.button(),
  X: Input.button(),
  C: Input.button(),
  V: Input.button(),
  Go: Input.button(),
  Pause: Input.button()
})
export const DefaultKeys = Input.bind(Keys, {
  Q: [Input.key("KeyQ")],
  W: [Input.key("KeyW")],
  E: [Input.key("KeyE")],
  R: [Input.key("KeyR")],
  A: [Input.key("KeyA")],
  S: [Input.key("KeyS")],
  D: [Input.key("KeyD")],
  F: [Input.key("KeyF")],
  Z: [Input.key("KeyZ")],
  X: [Input.key("KeyX")],
  C: [Input.key("KeyC")],
  V: [Input.key("KeyV")],
  Go: [],
  Pause: [Input.key("Escape")]
})
const tiles = [
  Keys.Q, Keys.W, Keys.E, Keys.R, Keys.A, Keys.S, Keys.D, Keys.F, Keys.Z, Keys.X, Keys.C, Keys.V
]

/** One night, as a session of its own. Playing again after dawn is a new one. */
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ running }: { readonly running: Effect.Effect<boolean> }) {
    const match = yield* Session.add("Match", StarfallGame, { frozen: Effect.map(running, on => !on) })
    return { match }
  })
}) {}

/** The page around the game: which run is on, and whether its clock is turning. */
export class Night extends Node.Service<Night>()("Night", {
  make: Effect.fnUntraced(function*() {
    const running = yield* Node.state(false)
    const played = yield* Node.state(false)
    const runs = yield* Node.group("Runs", Run, ({ match }) =>
      Node.connect(match.heard(Finished), () => running.set(false)))
    yield* runs.spawn({ running: running.get })
    /** What the run that is on shows. */
    const seen = Effect.flatMap(runs.all, ([run]) => Effect.map(run!.match.model, Option.getOrNull))

    yield* Node.connect(Seat.anyone.pressed(Keys.Go), Effect.fnUntraced(function*() {
      if ((yield* seen)?.finished === true) {
        yield* runs.free()
        yield* runs.spawn({ running: running.get })
      }
      yield* running.set(true)
      yield* played.set(true)
    }))
    yield* Node.connect(Seat.anyone.pressed(Keys.Pause), () => running.set(false))
    for (const [cell, letter] of tiles.entries()) {
      yield* Node.connect(Seat.anyone.pressed(letter), Effect.fnUntraced(function*() {
        if (yield* running.get) yield* Seat.of(Seat.first).tell(new Catch({ cell }))
      }))
    }
    return { running: running.get, played: played.get, seen }
  })
}) {}

/** The one button that repaints the sky, drawn by the node that owns the colour. */
const SkyView = Browser.node(Sky, h => h.button.attrs({ id: "sky" }).on("click", Hand.Paint).children("✧ Change sky"))

const StarfallView = Browser.node(Starfall, Effect.fnUntraced(function*(h, starfall) {
  const star = yield* starfall.star, left = yield* starfall.left
  const picture = () => h.svg.attrs({ viewBox: "0 0 100 100", "aria-hidden": "true" }).children(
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
      .attrs({ class: star === at ? "tile lit" : "tile", "aria-label": (star === at ? "Star " : "Sky ") + (at + 1) })
      .on("click", new Catch({ cell: at }))
      .children(picture(), h.kbd(letters[at]!.toUpperCase()))
  return h.div.attrs({ class: "panel" }).children(
    h.div.attrs({ class: "scores" }).children(
      h.text("Caught "),
      h.b.attrs({ id: "score" }).children(String(yield* starfall.score)),
      h.span(h.text("Star "), h.b.attrs({ id: "round" }).children((yield* starfall.round) + " / " + rounds))
    ),
    h.div.attrs({ class: "line" }).children(h.div.attrs({ id: "meter", style: "width:" + left * 100 + "%" })),
    h.div.attrs({ class: "board" }).children(...Array.from({ length: cells }, (_, at) => tile(at))),
    h.footer(...h.nodes(SkyView), h.p("Same stars in every sky"))
  )
}))

const RunView = Browser.node(Run, (h, { match }) => h.div(h.session(match, StarfallView)))

export const NightView = Browser.node(Night, Effect.fnUntraced(function*(h, night) {
  const running = yield* night.running, played = yield* night.played, seen = yield* night.seen
  const over = seen?.finished === true
  const title = over ? seen.score + " of " + rounds + " stars" : played ? "Paused" : "Catch the stars"
  return h.div.attrs({ class: "night", "data-sky": String(seen?.sky ?? 0) }).children(
    h.main(
      h.header(
        h.h1("Starfall"),
        h.button.attrs({ id: "pause" }).disabled(!running).on("click", Keys.Pause).children("Pause")
      ),
      h.section(
        h.div.attrs({ class: "stage" }).children(
          ...h.nodes(RunView),
          h.div.attrs({ id: "veil", ...(running && { hidden: "" }) }).children(
            h.h2.attrs({ id: "title" }).children(title),
            h.p("Tap a glowing star or press its letter."),
            h.button.attrs({ id: "go" }).on("click", Keys.Go).children(over ? "Play again" : played ? "Resume" : "Start")
          )
        )
      )
    )
  )
}))
