/**
 * The page Rally Bay runs: the picture of the court, the HTML around it, and the node that joins the room.
 *
 * With a `<meta name="rally-server">` the page plays against whoever else is in the room. Without one it plays alone,
 * and the court plays the other side.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Node2D, Session, Tick } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { backdrop, ball, paddle } from "./server-court.ts"
import { Ball, CourtGame, Pad, Paddle, RallyBay, room, type Side } from "./server.ts"

/** The page. The picture of a paddle asks it who sits here. */
class Bay extends Node.Contract<Bay, { readonly match: Session.MatchOf<typeof CourtGame> }>()("Bay") {}

class PaddleView extends Node.Service<PaddleView>()("PaddleView", {
  make: ({ side, player }: Node.Observed<typeof Paddle>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const own = yield* player, seats = yield* (yield* Bay).match.seats
    return h.paint("paddle", ctx => paddle(ctx, side, seats.some(seat => seat.player === own)))
  }))
}) {}

class BallView extends Node.Service<BallView>()("BallView", {
  make: ({ at, velocity }: Node.Observed<typeof Ball>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const speed = yield* velocity, x = yield* Node.between(Effect.map(at, ({ x }) => x))
    return h.paint("ball", ctx => ball(ctx, speed, x / 19))
  }))
}) {}

/** It stands at the corner of the playfield, which the paddles and the ball are placed from. */
class CourtView extends Node.Service<CourtView>()("CourtView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof RallyBay>) {
    yield* Node2D.place({ x: 60, y: 45 })
    yield* Draw2D.Image.add("Court", { image: backdrop(), x: -60, y: -45, width: 920, height: 490 })
    yield* Node.follow(Paddle, PaddleView)
    yield* Node.follow(Ball, BallView)
  })
}) {}

/** The arrow buttons of one paddle. A page shows them for the paddle it plays, and for no other. */
const PaddleScreen = Browser.node(Paddle, (h, { player }) => Effect.map(player, own => {
  if (!h.seats.some(seat => seat.player === own)) return h.text("")
  const arrow = (d: string) =>
    h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
  return h.span.class("pad").children(
    h.button.attrs({ id: "up", "aria-label": "Move up" }).on("click", Pad.Nudge({ by: -46 }))
      .children(arrow("M5 11l7-7 7 7M12 5v15")),
    h.button.attrs({ id: "down", "aria-label": "Move down" }).on("click", Pad.Nudge({ by: 46 }))
      .children(arrow("M5 13l7 7 7-7M12 19V4"))
  )
}))

// The ball is where this page predicts it. A point is on the board, and the match won, once the match has confirmed it.
const Score = Browser.node(RallyBay, Effect.fnUntraced(function*(h, court) {
  const { coral, blue } = h.confirmed(court => court.score) ?? (yield* court.score)
  const label = (side: Side) => Effect.map(court.paddles[side].player, player =>
    player === undefined ? "CPU" : player === h.seats[0]?.player ? "You" : side === "coral" ? "Player 1" : "Player 2")
  return h.section.attr("aria-label", "Score").children(
    h.span.attr("id", "left").children(yield* label("coral")),
    h.b.attr("id", "coral").children(String(coral)),
    h.i(),
    h.b.attr("id", "blue").children(String(blue)),
    h.span.attr("id", "right").children(yield* label("blue"))
  )
}))

const Verdict = Browser.node(RallyBay, Effect.fnUntraced(function*(h, court) {
  const won = h.confirmed(court => court.won), me = h.seats[0]?.player
  const verdict = won === undefined ? ""
    : me === undefined ? "Match over"
    : (yield* court.paddles[won].player) === me ? "You win!" : "Opponent wins"
  return h.strong.attrs({ role: "status", ...(won ? {} : { hidden: "" }) }).children(verdict)
}))

const Controls = Browser.node(RallyBay, Effect.fnUntraced(function*(h, court) {
  const playing = yield* court.playing
  return h.div(
    h.div.class("info").children(
      h.span.attr("id", "goal").children("First to 5"),
      h.output("30 Hz · Tick " + h.tick)
    ),
    h.nav.attr("aria-label", "Game controls").children(
      ...h.nodes(PaddleScreen),
      h.button.attrs({ id: "start", ...(playing ? { disabled: "" } : {}) }).on("click", Pad.Serve)
        .children(playing ? "Rally · " + (yield* court.rally) : h.confirmed(court => court.won) ? "Play again" : "Serve")
    )
  )
}))

/** The room this page plays in, or none, which is a practice match on this machine alone. */
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="rally-server"]')?.content

const BayPage = Node.implement(Bay, {
  make: Effect.fnUntraced(function*() {
    const match = endpoint === undefined
      ? yield* Session.add("Court", Session.local(CourtGame))
      : yield* Session.add("Court", Session.online(CourtGame, { room }))
    yield* Node.follow(RallyBay, CourtView, { in: match })
    return { match }
  })
})
const picture = Browser.surface(BayPage, { size: [920, 490] })

const BayView = Browser.node(BayPage, Effect.fnUntraced(function*(h, { match }) {
  const link = yield* match.link, live = link.status === "live"
  const state = link.status === "connecting" ? "Connecting"
    : !live ? "Connection closed"
    : link.room === null ? "On this page"
    : link.member === null ? "Watching"
    : "WebSocket"
  return h.div.children(
    h.header(
      h.h1(
        h.svg.attrs({ viewBox: "0 0 68 50", "aria-hidden": "true" }).children(
          h.path.attrs({ d: "M1 17h20M6 26h11M10 35h9", stroke: "currentColor", "stroke-width": "5" }),
          h.circle.attrs({ cx: "43", cy: "25", r: "22", fill: "#d6ec54", stroke: "currentColor", "stroke-width": "4" }),
          h.path.attrs({
            d: "M21 24Q39 27 41 4M65 26Q47 23 45 46", stroke: "currentColor", "stroke-width": "4", fill: "none"
          })
        ),
        "Rally Bay"
      ),
      h.span.attrs({ id: "link", "data-ready": String(live) }).children(state)
    ),
    h.session(match, Score),
    live && h.div.class("field").children(
      h.viewport(picture, { label: "A paddle court on the bay. Drag on the court or use the arrow keys to move." }),
      h.session(match, Verdict)
    ),
    h.session(match, Controls),
    h.p(
      "Drag on the court or use the arrow keys to move. ",
      h.span.attr("id", "tip").children(
        endpoint === undefined ? "Press Space to serve." : "Open a second tab for two players."
      )
    )
  )
}))

/** The room reached over a WebSocket. It tells the page which member it plays before the match starts. */
const served = (at: string) =>
  Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () =>
      Effect.gen(function*() {
        const url = new URL(at, location.href)
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
        const connection = yield* Transport.connect(url)
        const seated: { readonly player?: unknown; readonly signature?: unknown } = JSON.parse(yield* connection.receive)
        return {
          connection,
          // A court with both paddles taken seats the page as a spectator, which has no member of its own.
          member: typeof seated.player === "string" ? seated.player : null,
          signature: typeof seated.signature === "string" ? seated.signature : "",
          maxPlayers: 2
        }
      })
  }))

const bindings = Layer.provide(Input.layerBindings({ key: "rally" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(BayView, document.getElementById("game")!, { actions: [Pad], clock: Tick.fixed(30) }))
    .pipe(Effect.provide([bindings, served(endpoint ?? ""), Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
