/**
 * The page of Little Current: the canvas, the controls and the root that joins the worker's match.
 *
 * `Session.Transport` hands the tree a port to a worker thread. The page predicts, the thread confirms, and the only
 * thing the page knows about its member is what the thread told it when the port opened.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Scene, Session, Tick } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { Current, CurrentLogic, Dive, draw, Pad, Pause, project, room, signature, Turn } from "./worker.ts"

declare const WORKER_SOURCE: string

export const Shoal = Canvas.scene(CurrentLogic).make({
  size: [800, 400],
  view: (h, model) => h.paint("shoal", ctx => draw(ctx, project(model)))
})

export const CurrentScreen = Screen.scene(CurrentLogic).make({
  view: (h, model) => h.div.children(
    h.viewport(Shoal, { label: "Shoal of fish" }),
    h.nav.attr("aria-label", "Shoal controls").children(
      h.button.attr("id", "turn").on("click", new Turn()).children("Turn"),
      h.button.attr("id", "up")
        .on("pointerdown", new Dive({ by: -1 })).on("pointerup", new Dive({ by: 0 }))
        .on("pointerleave", new Dive({ by: 0 })).children("Rise \u2191"),
      h.button.attr("id", "down")
        .on("pointerdown", new Dive({ by: 1 })).on("pointerup", new Dive({ by: 0 }))
        .on("pointerleave", new Dive({ by: 0 })).children("Dive \u2193"),
      h.button.attr("id", "pause").on("click", new Pause()).children(model.running ? "Pause" : "Resume")
    ),
    h.output(`Tick ${model.steps} \u00b7 ${model.turns} ${model.turns === 1 ? "turn" : "turns"}`)
  )
})

/** The page's own root. Its one child is the match the worker thread hosts. */
export const Page = Scene.local({ name: "Page" })
export const PageLogic = Page.logic({
  uses: [Scene.optional(Current)],
  children: () => ({ current: Session.online(CurrentLogic, { room, seats: 1 }) })
})

export const PageView = Screen.scene(PageLogic).make({
  view: h => h.div.children(
    h.children.current(CurrentScreen),
    h.aside(h.links.current?.status === "live" ? "Worker simulation" : "Connecting\u2026")
  )
})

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

const bindings = Layer.provide(Actions.layerBindings({ key: "current" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Screen.run(PageView, document.getElementById("game")!, {
    actions: [Pad], clock: Tick.fixed(30)
  })).pipe(Effect.provide(bindings), Effect.provide(threaded))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
