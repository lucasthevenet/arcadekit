import { Effect, Schema, Stream } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Asset } from "arcadekit/assets"
import { Browser, BrowserHost, Canvas, Renderer } from "arcadekit/browser"
import { Region } from "arcadekit/level"
import { Alpine, catalog, Drive, length, Ready, request, Reset, sections } from "./level.ts"
import { height, painter, width } from "./alpine-art.ts"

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

export const play = (sources: readonly string[]) => Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  let zoom = 100
  const maps = catalog(sources)
  const renderer = Renderer.define<null, Renderer.Frame<typeof Alpine.spec>, Canvas.CanvasUnavailable>({
    draw: null,
    open: (surface, size) => Effect.gen(function*() {
      const c = surface.getContext("2d")
      if (!c) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      const paint = painter()
      const resize = ([w, h]: Renderer.Size) => {
        surface.width = w
        surface.height = h
        c.setTransform(w / width, 0, 0, h / height, 0, 0)
      }
      resize(size)
      return {
        resize,
        present(batches) {
          for (const batch of batches) for (const frame of batch.nodes) paint(c, frame, zoom / 100)
        }
      }
    })
  })
  const west = new Drive({ direction: -1 }), east = new Drive({ direction: 1 }), stop = new Drive({ direction: 0 })
  const screen = renderer.scene(Alpine).make({
    size: [width * 2, height * 2],
    onPress: { ArrowLeft: west, ArrowRight: east, Space: stop, KeyR: new Reset() },
    view: (_, frame) => frame
  })
  const Controls = Browser.scene(Alpine).make({
    view: (h, m) => {
      const { tick, active, pending } = m.regions
      const remaining = pending[0] ? pending[0].tick - tick : 0
      const location = m.collected.length === sections.length ? "Mail run complete" :
        "Section " + (Math.floor(m.x / length) + 1) + " of " + sections.length
      const phase = remaining ? "Switch in " + remaining + (remaining === 1 ? " tick" : " ticks") :
        request(m).enter.length ? "Loading…" : active.length + (active.length === 1 ? " active section" : " active sections")
      const arrow = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
      const drive = (id: string, action: Drive) => h.button
        .attrs({ id, "aria-pressed": m.direction === action.direction ? "true" : "false" }).on("click", action)
      return h.div.class("hud").children(
        h.header(
          h.h1("Alpine Post"),
          h.nav.attr("aria-label", "Train controls").children(
            drive("west", west).children(arrow("M21 12H3m7-7-7 7 7 7"), "West"),
            drive("stop", stop).children(
              h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
                h.rect.attrs({ x: "5", y: "5", width: "14", height: "14", rx: "2", fill: "currentColor" })
              ), "Stop"
            ),
            drive("east", east).children("East", arrow("M3 12h18m-7-7 7 7-7 7")),
            h.button.attrs({ id: "reset", "aria-label": "Reset", title: "Reset" })
              .on("click", new Reset()).children(arrow("M3 4v6h6 M3 10a9 9 0 1 1 2 8"))
          )
        ),
        h.div.class("view").children(
          h.div.class("score").children(
            h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
              h.rect.attrs({ x: "1", y: "4", width: "22", height: "16", rx: "3" }),
              h.path.attr("d", "m2 6 10 8 10-8")
            ),
            "Mail ", h.span(h.span.attr("id", "count").children(String(m.collected.length)), " / " + sections.length)
          )
        ),
        h.section(
          h.div.class("route").children(
            h.div.class("bar").children(
              h.strong.attrs({ id: "location", "aria-live": "polite" }).children(location),
              h.span.attr("id", "phase").children(phase)
            ),
            h.div.class("track").children(
              sections.map(id => {
                const status = active.some(c => c.id === id) ? "active" :
                  pending.some(p => p.enter.some(c => c.id === id)) ? "queued" : ""
                return h.div.attr("id", "zone" + id).class(status, m.collected.includes(id) && "collected")
              }),
              h.i.attr("id", "marker").style({ left: (m.x / (length * sections.length) * 100).toFixed(2) + "%" })
            )
          ),
          Zoom(h, { onEmit: next => { zoom = next } })
        )
      )
    }
  })

  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  yield* BrowserHost.attach(Controls, host, document.getElementById("ui")!)

  // Outside simulation time, only fetch the newly requested sections. Record a Ready action
  // with immutable plans. Replays and restores never need the original editor files.
  const loading = host.changes(s => ({ ...request(s.model), restart: s.model.restart })).pipe(
    Stream.changesWith((a, b) =>
      a.restart === b.restart && a.enter.join() === b.enter.join() && a.leave.join() === b.leave.join()),
    Stream.runForEach(({ enter, leave }) => {
      if (!enter.length && !leave.length) return Effect.void
      return Effect.scoped(Effect.flatMap(Region.load(maps, enter), chunks => host.send(new Ready({ chunks }))))
    })
  )
  yield* Effect.raceFirst(loading, host.awaitExit)
})).pipe(Effect.provide(Asset.layer({ maxEntries: 2 })))
