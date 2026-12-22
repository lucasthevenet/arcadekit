/**
 * The page Rally Bay runs: the canvas view of the court, the HTML around it, and the root that joins the room.
 *
 * With a `<meta name="rally-server">` the root selects `Session.online` and the page plays against whoever else is in
 * the room; without one it selects `Session.local` and practises against the court itself.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Scene, Session, Tick } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { Court, CourtLogic, Nudge, Pad, Paddle, PaddleLogic, room, Serve } from "./server.ts"
import { court } from "./server-court.ts"

/** Which side this machine plays, out of the paddles the match holds. A spectator plays none. */
const sideOf = (paddles: ReadonlyMap<string | null, { readonly side: "coral" | "blue" }>, me: string | undefined) =>
  (me === undefined ? undefined : paddles.get(me)?.side) ?? null

export const CourtView = Canvas.scene(CourtLogic).make({
  size: [920, 490],
  view: (h, model) =>
    h.paint("court", ctx =>
      court(ctx, model, { x: h.lerp(m => m.x), y: h.lerp(m => m.y) }, sideOf(h.all(Paddle), h.seats[0]?.player)))
})

/** The nav buttons of one paddle. Every peer draws every paddle, and only its own player's has controls. */
export const PaddleScreen = Screen.scene(PaddleLogic).make({
  view: h => {
    const arrow = (d: string) =>
      h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
    if (!h.seats.some(({ player }) => player === h.key)) return h.span()
    return h.span.class("pad").children(
      h.button.attrs({ id: "up", "aria-label": "Move up" }).on("click", new Nudge({ by: -46 }))
        .children(arrow("M5 11l7-7 7 7M12 5v15")),
      h.button.attrs({ id: "down", "aria-label": "Move down" }).on("click", new Nudge({ by: 46 }))
        .children(arrow("M5 13l7 7 7-7M12 19V4"))
    )
  }
})

export const CourtScreen = Screen.scene(CourtLogic).make({
  view: (h, model) => {
    const paddles = h.all(Paddle)
    const me = h.seats[0]?.player
    const yours = sideOf(paddles, me)
    const played = (which: "coral" | "blue") => [...paddles].find(([, paddle]) => paddle.side === which)?.[0]
    const label = (which: "coral" | "blue") => {
      const by = played(which)
      return by === undefined ? "CPU" : by === me ? "You" : which === "coral" ? "Player 1" : "Player 2"
    }
    const won = model.coral.score === 5 || model.blue.score === 5
    const win = yours === null ? "Match over" : model[yours].score === 5 ? "You win!" : "Opponent wins"
    return h.div.children(
      h.section.attr("aria-label", "Score").children(
        h.span.attr("id", "left").children(label("coral")),
        h.b.attr("id", "coral").children(String(model.coral.score)),
        h.i(),
        h.b.attr("id", "blue").children(String(model.blue.score)),
        h.span.attr("id", "right").children(label("blue"))
      ),
      h.div.class("field").children(
        h.viewport(CourtView, { label: "A paddle court on the bay. Drag on the court or use the arrow keys to move." }),
        h.strong.attrs({ role: "status", ...(won ? {} : { hidden: "" }) }).children(won ? win : "")
      ),
      h.div.class("info").children(
        h.span.attr("id", "goal").children("First to 5"),
        h.output("30 Hz · Tick " + model.tick)
      ),
      h.nav.attr("aria-label", "Game controls").children(
        h.children.paddles(PaddleScreen),
        h.button.attrs({ id: "start", ...(model.playing ? { disabled: "" } : {}) }).on("click", new Serve())
          .children(model.playing ? "Rally · " + model.rally : won ? "Play again" : "Serve")
      )
    )
  }
})

/** The room this page plays in, or none, which is a practice match on this machine alone. */
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="rally-server"]')?.content

export const Bay = Scene.local({ name: "Bay" })
export const BayLogic = Bay.logic({
  uses: [Scene.optional(Court)],
  children: () => ({
    court: endpoint === undefined
      ? Session.local(CourtLogic, { seats: 1 })
      : Session.online(CourtLogic, { room, seats: 2 })
  })
})

export const BayView = Screen.scene(BayLogic).make({
  view: h => {
    const link = h.links.court
    const state = link === undefined ? "Offline"
      : link.status === "connecting" ? "Connecting"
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
        h.span.attrs({ id: "link", "data-ready": String(link?.status === "live") }).children(state)
      ),
      h.children.court(CourtScreen),
      h.p(
        "Drag on the court or use the arrow keys to move. ",
        h.span.attr("id", "tip").children(
          endpoint === undefined ? "Press Space to serve." : "Open a second tab for two players."
        )
      )
    )
  }
})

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

const bindings = Layer.provide(Actions.layerBindings({ key: "rally" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Screen.run(BayView, document.getElementById("game")!, { actions: [Pad], clock: Tick.fixed(30) }))
    .pipe(Effect.provide(bindings), Effect.provide(served(endpoint ?? "")))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
