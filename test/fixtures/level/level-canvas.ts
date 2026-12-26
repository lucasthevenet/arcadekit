import { Effect, Layer, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Input, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"
import { Region } from "arcadekit/level"
import { Scalar } from "arcadekit/math"
import { AlpineGame, AlpineRoute, catalog, Controls, Freight, length, sections } from "./level.ts"
import { height, painter, width } from "./alpine-art.ts"

const paint = painter()

/** The picture of the route. How close it looks is a choice of the page, so it asks the match and follows none of its nodes. */
class RouteView extends Node.Service<RouteView>()("RouteView", {
  make: ({ match, zoom }: { readonly match: Session.MatchOf<typeof AlpineGame>; readonly zoom: Node.Reading<number> }) =>
    Canvas.paint(Effect.fnUntraced(function*(h) {
      const now = Option.getOrUndefined(yield* match.predicted(({ train, depots, letters }) => Effect.all({
        x: train.x, direction: train.direction, left: train.left, depots, letters, tick: Node.tick
      })))
      if (!now) return null
      // A train that starts over jumps back.
      const x = yield* Node.between(Effect.map(match.predicted(({ train }) => train.x), Option.getOrElse(() => now.x)),
        (from, to, t) => Math.abs(to - from) > 4 ? to : Scalar.lerp(from, to, t))
      const scale = (yield* zoom) / 100
      return h.paint("route", ctx => paint(ctx, { ...now, x }, now.tick, scale))
    }))
}) {}

/**
 * The dispatcher of this machine. Loading maps is work outside simulation time, so a node of the page holds the session
 * and fetches what the train asks for, then hands the plans over as `Freight.Ready`. That is input, which a session
 * records, so replays and restores never need the editor files again.
 */
class Dispatcher extends Node.Service<Dispatcher>()("Dispatcher", {
  make: Effect.fnUntraced(function*({ maps }: { readonly maps: ReturnType<typeof catalog> }) {
    const match = yield* Session.add("Route", Session.local(AlpineGame))
    /** In percent. The slider starts there too. */
    const zoom = yield* Node.state(100)
    yield* RouteView.add("View", { match, zoom: zoom.get })
    const asked = yield* Node.state("")
    yield* Node.process(Effect.gen(function*() {
      const route = yield* match.read(({ wanted, run }) => Effect.all({ wanted, run }))
      if (Option.isNone(route)) return
      const { wanted: { enter }, run } = route.value, key = run + ":" + enter.join()
      if (!enter.length || key === (yield* asked.get)) return
      yield* asked.set(key)
      // A map that cannot be read is a broken build, not a state this game plays on.
      const load = Effect.scoped(Effect.orDie(Region.load(maps, enter)))
      yield* Node.fork(Effect.flatMap(load, chunks => Seat.of(Seat.first).press(Freight.Ready({ chunks }))))
    }))
    return { match, zoom: zoom.set }
  })
}) {}

const screen = Browser.surface(Dispatcher, { size: [width, height] })

const Toolbar = Browser.node(AlpineRoute, Effect.fnUntraced(function*(h, { train }) {
  const heading = yield* train.direction
  const arrow = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
  const drive = (id: string, direction: number, button: Input.Pressable) => h.button
    .attrs({ id, "aria-pressed": heading === direction ? "true" : "false" }).on("click", button)
  return h.header(
    h.h1("Alpine Post"),
    h.nav.attr("aria-label", "Train controls").children(
      drive("west", -1, Controls.West).children(arrow("M21 12H3m7-7-7 7 7 7"), "West"),
      drive("stop", 0, Controls.Stop).children(
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
          h.rect.attrs({ x: "5", y: "5", width: "14", height: "14", rx: "2", fill: "currentColor" })
        ), "Stop"
      ),
      drive("east", 1, Controls.East).children("East", arrow("M3 12h18m-7-7 7 7-7 7")),
      h.button.attrs({ id: "reset", "aria-label": "Reset", title: "Reset" })
        .on("click", Controls.Restart).children(arrow("M3 4v6h6 M3 10a9 9 0 1 1 2 8"))
    )
  )
}))

const Mail = Browser.node(AlpineRoute, Effect.fnUntraced(function*(h, route) {
  const collected = yield* route.collected
  return h.div.class("view").children(
    h.div.class("score").children(
      h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
        h.rect.attrs({ x: "1", y: "4", width: "22", height: "16", rx: "3" }),
        h.path.attr("d", "m2 6 10 8 10-8")
      ),
      "Mail ", h.span(h.span.attr("id", "count").children(String(collected.length)), " / " + sections.length)
    )
  )
}))

const Journey = Browser.node(AlpineRoute, Effect.fnUntraced(function*(h, route) {
  const { tick, active, pending } = yield* route.regions, x = yield* route.train.x, collected = yield* route.collected
  const remaining = pending[0] ? pending[0].tick - tick : 0
  const location = collected.length === sections.length ? "Mail run complete" :
    "Section " + (Math.floor(x / length) + 1) + " of " + sections.length
  const phase = remaining ? "Switch in " + remaining + (remaining === 1 ? " tick" : " ticks") :
    (yield* route.wanted).enter.length ? "Loading…" : active.length + (active.length === 1 ? " active section" : " active sections")
  return h.div.class("route").children(
    h.div.class("bar").children(
      h.strong.attrs({ id: "location", "aria-live": "polite" }).children(location),
      h.span.attr("id", "phase").children(phase)
    ),
    h.div.class("track").children(
      sections.map(id => {
        const status = active.some(c => c.id === id) ? "active" :
          pending.some(p => p.enter.some(c => c.id === id)) ? "queued" : ""
        return h.div.attr("id", "zone" + id).class(status, collected.includes(id) && "collected")
      }),
      h.i.attr("id", "marker").style({ left: (x / (length * sections.length) * 100).toFixed(2) + "%" })
    )
  )
}))

const Camera = UiSchema.TaggedEnum({ Zoom: { percent: Schema.Int } })
const Zoom = Html.component({
  name: "Zoom", model: Schema.Int, message: Camera, events: Schema.Int
}).make({
  init: () => 100,
  update: { Zoom: ($, { percent }) => $.set(percent).emit(percent) },
  view: (h, percent) => h.div.class("camera").children(
    h.small.attr("id", "zoomLabel").children("Camera zoom"),
    h.label(
      h.input.attrs({ type: "range", id: "zoom", min: "75", max: "130", step: "5", "aria-labelledby": "zoomLabel" })
        .value(String(percent)).on("input", ({ value }) => Camera.Zoom({ percent: Number(value) })),
      h.output.attrs({ id: "scale", for: "zoom" }).children(percent + "%")
    )
  )
})

const Page = Browser.node(Dispatcher, (h, { match, zoom }) => h.div.class("hud").children(
  h.session(match, Toolbar),
  h.viewport(screen, { label: "Train route. Left or right to travel, Space to stop and R to restart." }),
  h.session(match, Mail),
  h.section(h.session(match, Journey), Zoom(h, { onEmit: zoom }))
))

export const play = (element: HTMLElement, sources: readonly string[]) =>
  Browser.run(Page, element, { props: { maps: catalog(sources) }, input: [Controls] }).pipe(
    Effect.scoped,
    Effect.provide([
      Asset.layer({ maxEntries: 2 }), Canvas.configure({ pixelRatio: 2 }).layer,
      Layer.provide(Input.layerBindings({ key: "level" }), KeyValueStore.layerMemory)
    ])
  )
