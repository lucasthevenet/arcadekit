import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"
import { AlpineRoute, catalog, Controls, Dispatcher, length, sections } from "./level.ts"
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
  const screen = Canvas.configure({ pixelRatio: 2 }).node(AlpineRoute, { size: [width, height] },
    Effect.fnUntraced(function*(h, { train, depots, letters }) {
      const now = yield* Effect.all({ x: train.x, direction: train.direction, left: train.left, depots, letters })
      // A train that starts over jumps back.
      const between = h.lerp(route => route.train.x), x = Math.abs(between - now.x) > 4 ? now.x : between
      return h.paint("route", ctx => paint(ctx, { ...now, x }, h.tick, zoom / 100))
    }))
  const Hud = Browser.node(AlpineRoute, Effect.fnUntraced(function*(h, route) {
    const { tick, active, pending } = yield* route.regions
    const x = yield* route.train.x, heading = yield* route.train.direction, collected = yield* route.collected
    const remaining = pending[0] ? pending[0].tick - tick : 0
    const location = collected.length === sections.length ? "Mail run complete" :
      "Section " + (Math.floor(x / length) + 1) + " of " + sections.length
    const phase = remaining ? "Switch in " + remaining + (remaining === 1 ? " tick" : " ticks") :
      (yield* route.wanted).enter.length ? "Loading…" : active.length + (active.length === 1 ? " active section" : " active sections")
    const arrow = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
    const drive = (id: string, direction: number, button: Input.Pressable) => h.button
      .attrs({ id, "aria-pressed": heading === direction ? "true" : "false" }).on("click", button)
    return h.div.class("hud").children(
      h.header(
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
      ),
      h.viewport(screen, { label: "Train route. Left or right to travel, Space to stop and R to restart." }),
      h.div.class("view").children(
        h.div.class("score").children(
          h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
            h.rect.attrs({ x: "1", y: "4", width: "22", height: "16", rx: "3" }),
            h.path.attr("d", "m2 6 10 8 10-8")
          ),
          "Mail ", h.span(h.span.attr("id", "count").children(String(collected.length)), " / " + sections.length)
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
              return h.div.attr("id", "zone" + id).class(status, collected.includes(id) && "collected")
            }),
            h.i.attr("id", "marker").style({ left: (x / (length * sections.length) * 100).toFixed(2) + "%" })
          )
        ),
        Zoom(h, { onEmit: next => { zoom = next } })
      )
    )
  }))

  // The dispatcher above the session fetches each newly requested section and hands the plans over as input.
  const Page = Browser.node(Dispatcher, (h, { match }) => h.session(match, Hud))
  yield* Browser.run(Page, element, { props: { maps: catalog(sources) }, actions: [Controls] })
})).pipe(
  Effect.provide(Asset.layer({ maxEntries: 2 })),
  Effect.provide(Layer.provide(Input.layerBindings({ key: "level" }), KeyValueStore.layerMemory))
)
