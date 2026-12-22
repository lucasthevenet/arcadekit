import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"
import { AlpineLogic, catalog, Controls, dispatcher, Drive, length, request, Reset, sections } from "./level.ts"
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

export const play = (element: HTMLElement, sources: readonly string[]) => Effect.scoped(Effect.gen(function*() {
  let zoom = 100
  const paint = painter()
  const west = new Drive({ direction: -1 }), east = new Drive({ direction: 1 }), stop = new Drive({ direction: 0 })
  const screen = Canvas.configure({ pixelRatio: 2 }).scene(AlpineLogic).make({
    size: [width, height],
    view: (h, model) => h.paint("route", ctx => paint(ctx, model, h, zoom / 100))
  })
  const Hud = Browser.scene(AlpineLogic).make({
    view: (h, m) => {
      const { tick, active, pending } = m.regions
      const remaining = pending[0] ? pending[0].tick - tick : 0
      const location = m.collected.length === sections.length ? "Mail run complete" :
        "Section " + (Math.floor(m.x / length) + 1) + " of " + sections.length
      const phase = remaining ? "Switch in " + remaining + (remaining === 1 ? " tick" : " ticks") :
        request(m).enter.length ? "Loading…" : active.length + (active.length === 1 ? " active section" : " active sections")
      const arrow = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
      const drive = (id: string, message: Drive) => h.button
        .attrs({ id, "aria-pressed": m.direction === message.direction ? "true" : "false" }).on("click", message)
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
        h.viewport(screen, { label: "Train route. Left or right to travel, Space to stop and R to restart." }),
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

  // The dispatcher above the session fetches each newly requested section and hands the plans over as a message.
  const Page = Browser.scene(dispatcher(catalog(sources))).make({
    view: h => h.div.class("page").children(h.children.route(Hud))
  })
  yield* Browser.run(Page, element, { actions: [Controls] })
})).pipe(
  Effect.provide(Asset.layer({ maxEntries: 2 })),
  Effect.provide(Layer.provide(Input.layerBindings({ key: "level" }), KeyValueStore.layerMemory))
)
