/**
 * The page of Little Current: the picture of the shoal, the controls and the root that joins the worker's match.
 *
 * `Session.Transport` hands the page a port to a worker thread. The page predicts, the thread confirms, and the only
 * thing the page knows about its member is what the thread told it when the port opened.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { draw, Pad, project, room, Shoal, ShoalGame, signature } from "./worker.ts"

declare const WORKER_SOURCE: string

/** No fish is a node. All of them are drawn here, from the head of the shoal. */
class ShoalView extends Node.Service<ShoalView>()("ShoalView", {
  make: ({ head }: Node.Observed<typeof Shoal>) =>
    Canvas.paint(h => Effect.map(head, head => h.paint("shoal", ctx => draw(ctx, project(head)))))
}) {}

/** The page's own root. What it holds is the match the worker thread hosts, and the picture that follows it. */
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Current", Session.online(ShoalGame, { room, seats: 1 }))
    yield* Node.follow(Shoal, ShoalView, { in: match })
    return { match }
  })
}) {}
const picture = Browser.surface(Page, { size: [800, 400] })

const Controls = Browser.node(Shoal, Effect.fnUntraced(function*(h, shoal) {
  const { steps, turns } = yield* shoal.head
  return h.div.children(
    h.nav.attr("aria-label", "Shoal controls").children(
      h.button.attr("id", "turn").on("click", Pad.Turn).children("Turn"),
      h.button.attr("id", "up")
        .on("pointerdown", Pad.Steer({ by: -1 })).on("pointerup", Pad.Steer({ by: 0 }))
        .on("pointerleave", Pad.Steer({ by: 0 })).children("Rise \u2191"),
      h.button.attr("id", "down")
        .on("pointerdown", Pad.Steer({ by: 1 })).on("pointerup", Pad.Steer({ by: 0 }))
        .on("pointerleave", Pad.Steer({ by: 0 })).children("Dive \u2193"),
      h.button.attr("id", "pause").on("click", Pad.Pause).children((yield* shoal.running) ? "Pause" : "Resume")
    ),
    h.output(`Tick ${steps} \u00b7 ${turns} ${turns === 1 ? "turn" : "turns"}`)
  )
}))

const PageView = Browser.node(Page, (h, { match }) =>
  Effect.map(match.link, ({ status }) => {
    const live = status === "live"
    return h.div.children(
      live && h.viewport(picture, { label: "Shoal of fish" }),
      h.session(match, Controls),
      h.aside(live ? "Worker simulation" : "Connecting\u2026")
    )
  }))

/** The room is a worker thread, reached over its port. It says which member this page plays. */
const threaded = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: () =>
    Effect.gen(function*() {
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }))
      const worker = new Worker(url)
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        worker.terminate()
        URL.revokeObjectURL(url)
      }))
      const connection = yield* Transport.port(worker)
      const seated: { readonly player?: unknown; readonly signature?: unknown } = JSON.parse(yield* connection.receive)
      return {
        connection,
        member: typeof seated.player === "string" ? seated.player : null,
        signature: typeof seated.signature === "string" ? seated.signature : signature,
        maxPlayers: 1
      }
    })
}))

const bindings = Layer.provide(Input.layerBindings({ key: "current" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(PageView, document.getElementById("game")!, {
    actions: [Pad], clock: Tick.fixed(30)
  })).pipe(Effect.provide([bindings, threaded, Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
