import { Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Component, Mount } from "effect/ui"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Desk, Ferry, Log, type Night, Radio, Signal, Watch, answers, context, lamps, ringable, route, signals, DefaultKeys, WatchKeys } from "./dialogue.ts"

/** An answer leaves the page with its line. If it held the focus, the next one takes it, or else a buoy does. */
const KeepFocus = Mount.make("KeepFocus", { args: { turn: Schema.Int } }, (node: HTMLElement, _args, changes) =>
  Effect.gen(function*() {
    const page = node.ownerDocument
    let held: EventTarget | null = null
    const focused = (event: FocusEvent) => { held = event.target }
    yield* Effect.acquireRelease(
      Effect.sync(() => page.addEventListener("focusin", focused)),
      () => Effect.sync(() => page.removeEventListener("focusin", focused))
    )
    yield* Stream.runForEach(changes, () => Effect.sync(() => {
      if (!(held instanceof HTMLElement) || held.isConnected || page.activeElement !== page.body) return
      const next = node.querySelector<HTMLElement>(":enabled") ?? page.querySelector<HTMLElement>(".lamp:enabled")
      next?.focus({ preventScroll: true })
    }))
  }).pipe(Effect.as(Component.noop)))

const FerryView = Browser.node(Ferry, Effect.fnUntraced(function*(h, ferry) {
  const m = yield* ferry.night
  const { node, text, ended } = Radio.view(m.radio, context(m))
  const beacons = Log.view(m.log, "Beacons")
  const path = route(m)
  const count = signals(m)
  const lit = new Set(beacons.objectives.filter(o => o.current > 0).map(o => o.id))
  const village = node === "village" || node === "villageEnd"
  const offset = ended ? 206 : count * 48
  const icon = (id: string, size: string) =>
    h.svg.attrs({ viewBox: size, "aria-hidden": "true" }).children(h.use.attr("href", "#" + id))
  return h.div(
    h.header(
      h.h1(icon("anchor", "0 0 56 56"), "The Last Ferry"),
      h.div.class("tools").children(
        h.div.class("medals").attr("title", "Keeper badges").children(
          icon("badge", "0 0 44 44"), h.span(h.strong.attr("id", "badges").children(String(m.badges)), " / 2")),
        h.button.attrs({ id: "reset", title: "Restart (R)", "aria-label": "Restart" }).on("click", Watch.Restart)
          .children(icon("again-icon", "0 0 24 24"))
      )
    ),
    h.article(
      h.section.attrs({ id: "bay", "aria-label": "Harbor", "data-node": node }).children(
        h.div.class("ocean").children(
          h.svg.class("harbor").attrs({ "aria-hidden": "true", viewBox: "0 0 1080 448" }).children(
            h.use.attr("href", "#harbor"),
            h.g.attr("id", "ship").style({
              transform: `translate(${535 + (village ? -offset : offset)}px, ${ended ? 231 : 238 + count * 3}px)`
            }).children(h.g.class("heading").children(h.g.class("bob").children(h.use.attr("href", "#ferry")))),
            h.use.attr("href", "#shore")
          ),
          ...lamps.map(id =>
            h.button.key(id).attrs({ id, "aria-label": "Buoy " + id + (lit.has(id) ? ", lit" : ", dark") })
              .class("lamp", lit.has(id) && "lit", path?.slice(0, count).includes(id) && "signalled")
              .disabled(!ringable(m, id)).on("click", new Signal({ lamp: id }))
              .children(
                h.svg.attrs({ viewBox: "0 0 108 112", "aria-hidden": "true" }).children(
                  h.use.attr("href", "#float"),
                  h.g.class("bob").attrs({ stroke: "#112038", "stroke-width": "3.5", "stroke-linejoin": "round" }).children(
                    h.use.attr("href", "#buoy"),
                    h.rect.class("glass").attrs(
                      { x: "38", y: "29", width: "32", height: "21", rx: "2", fill: "#83bcca", stroke: "none" }),
                    h.use.attr("href", "#cage"),
                    h.circle.class("shine").attrs({ cx: "54", cy: "40", r: "66", fill: "url(#bloom)", stroke: "none" })
                  )
                ),
                h.span(id)
              )
          )
        )
      ),
      h.div.class("status").attrs({
        id: "status", ...(!["lights", "cove", "village"].includes(node) && { hidden: "" })
      }).children(
        h.span.attr("id", "task").children(
          path ? Log.status(m.log, "Crossing") === "Active" ? "Signal the route" : "Channel clear" :
            beacons.status === "Active" ? "Light the buoys" : "All lanterns lit"),
        h.div.attr("id", "chart").children(...(path ?? lamps).flatMap((id, i) => {
          const done = path ? count > i : lit.has(id)
          const mark = h.span.class(done ? "done" : path && i === count && "current")
            .attr("aria-label", id + (done ? " complete" : " pending")).children(id)
          return i && path ? [h.text("→"), mark] : [mark]
        }))
      ),
      h.section.class("panel").attr("aria-label", "Conversation").children(
        h.div.class("portrait").children(icon("moss", "0 0 150 150")),
        h.div.class("conversation").attr("aria-live", "polite").children(
          h.div.class("title").children(
            h.h2("Moss"), h.span.attr("id", "role").children(ended ? "Journey complete" : "Ferry captain")),
          h.p.attr("id", "line").children(text)
        ),
        h.div.attr("id", "answers").onMount(KeepFocus({ turn: m.radio.turn })).children(
          ...answers(m).map(({ id, text, enabled, input }) =>
            h.button.key(node + id).attr("id", id).disabled(!enabled).on("click", input).children(text)))
      )
    )
  )
}))

function hint(m: Night) {
  const { node, ended } = Radio.view(m.radio, context(m))
  const path = route(m)
  return ended ? "Two badges earned. Try the other route for a different ending." :
    Log.status(m.log, "Beacons") === "Active" ? "Tap the unlit buoys in any order." :
    Log.status(m.log, "Crossing") === "Active" ? "Next signal · " + path![signals(m)] :
    node === "chart" ? "Your choice changes the route and the ending." :
    node === "lights" ? "Ring the bell to earn your first badge." :
    path ? "Bring the ferry in to earn your second badge." : "Choose a reply to continue."
}

const DeskView = Browser.node(Desk, Effect.fnUntraced(function*(h, { match, refusal }) {
  const night = Option.getOrUndefined(yield* match.predicted(ferry => ferry.night))
  return h.main(
    h.session(match, FerryView),
    h.footer(
      h.span.attrs({ id: "hint", role: "status" }).children((yield* refusal) || night && hint(night)),
      h.span.class("keys").children(
        h.kbd("1"), h.kbd("2"), " Reply ", h.kbd("A"), h.kbd("B"), h.kbd("C"), " Signal")
    )
  )
}))

const bindings = Layer.provide(Input.layerStore({ key: "dialogue" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(DeskView, document.getElementById("game")!, { swallow: [] }).pipe(Effect.provide(Input.layer(DefaultKeys, WatchKeys))))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
