/**
 * The page Rally Bay runs: the canvas view of the court, the HTML around it, and the node that joins the room.
 *
 * With a `<meta name="rally-server">` the page plays against whoever else is in the room. Without one it plays alone,
 * and the court plays the other side.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Mat3, Vec2 } from "arcadekit/math"
import { Transport } from "arcadekit/transport"
import { backdrop, ball, paddle } from "./server-court.ts"
import { Ball, CourtGame, Pad, Paddle, RallyBay, room, type Side } from "./server.ts"

const PaddleView = Canvas.node(Paddle, Effect.fnUntraced(function*(h, { side, player }) {
  const own = yield* player
  return h.paint("paddle", ctx => paddle(ctx, side, h.seats.some(seat => seat.player === own)))
}))

const BallView = Canvas.node(Ball, (h, { velocity }) =>
  Effect.map(velocity, velocity => h.paint("ball", ctx => ball(ctx, velocity, h.pose.x / 19))))

const CourtView = Canvas.node(RallyBay, { size: [920, 490] }, h => [
  h.paint("court", ctx => ctx.drawImage(backdrop(), 0, 0, 920, 490)),
  h.group("field", { transform: Mat3.translation(Vec2.make(60, 45)) }, ...h.nodes(PaddleView, BallView))
])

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

const CourtScreen = Browser.node(RallyBay, Effect.fnUntraced(function*(h, court) {
  // The ball is where this page predicts it. A point is on the board once the match has confirmed it.
  const { coral, blue } = h.confirmed(court => court.score) ?? (yield* court.score)
  const playing = yield* court.playing, rally = yield* court.rally
  const me = h.seats[0]?.player
  const players = { coral: yield* court.paddles.coral.player, blue: yield* court.paddles.blue.player }
  const label = (side: Side) =>
    players[side] === undefined ? "CPU" : players[side] === me ? "You" : side === "coral" ? "Player 1" : "Player 2"
  const won = coral === 5 ? "coral" : blue === 5 ? "blue" : undefined
  const verdict = won && (me === undefined ? "Match over" : players[won] === me ? "You win!" : "Opponent wins")
  return h.div.children(
    h.section.attr("aria-label", "Score").children(
      h.span.attr("id", "left").children(label("coral")),
      h.b.attr("id", "coral").children(String(coral)),
      h.i(),
      h.b.attr("id", "blue").children(String(blue)),
      h.span.attr("id", "right").children(label("blue"))
    ),
    h.div.class("field").children(
      h.viewport(CourtView, { label: "A paddle court on the bay. Drag on the court or use the arrow keys to move." }),
      h.strong.attrs({ role: "status", ...(won ? {} : { hidden: "" }) }).children(verdict ?? "")
    ),
    h.div.class("info").children(
      h.span.attr("id", "goal").children("First to 5"),
      h.output("30 Hz · Tick " + h.tick)
    ),
    h.nav.attr("aria-label", "Game controls").children(
      ...h.nodes(PaddleScreen),
      h.button.attrs({ id: "start", ...(playing ? { disabled: "" } : {}) }).on("click", Pad.Serve)
        .children(playing ? "Rally · " + rally : won ? "Play again" : "Serve")
    )
  )
}))

/** The room this page plays in, or none, which is a practice match on this machine alone. */
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="rally-server"]')?.content

class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const match = endpoint === undefined
      ? yield* Session.add("Court", Session.local(CourtGame))
      : yield* Session.add("Court", Session.online(CourtGame, { room }))
    return { match }
  })
}) {}

const BayView = Browser.node(Bay, Effect.fnUntraced(function*(h, { match }) {
  const link = yield* match.link
  const state = link.status === "connecting" ? "Connecting"
    : link.status !== "live" ? "Connection closed"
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
      h.span.attrs({ id: "link", "data-ready": String(link.status === "live") }).children(state)
    ),
    h.session(match, CourtScreen),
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
    .pipe(Effect.provide(bindings), Effect.provide(served(endpoint ?? "")))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
