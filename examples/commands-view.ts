import { Effect } from "effect"
import { Session } from "arcadekit"
import { Browser, BrowserHost } from "arcadekit/browser"
import { Listen, Live, Radio, routes, Tune } from "./commands.ts"

const Station = Browser.scene(Radio).make({
  view: (h, model) => h.div(
    h.header(h.h1("Trail Radio"), h.output(model.listening ? "Radio · " + model.pulse : "Radio off")),
    h.article(
      h.svg.attrs({ viewBox: "0 0 800 300", "aria-hidden": "true" }).children(h.use.attr("href", "#landscape")),
      h.div(h.strong(model.route), h.span(model.weather))
    ),
    h.nav(
      routes.map(route => h.button.attr("aria-pressed", route === model.route ? "true" : "false")
        .on("click", new Tune({ route })).children(route)),
      h.label(
        h.input.attr("type", "checkbox").checked(model.listening)
          .on("change", ({ checked }) => new Listen({ enabled: checked })),
        "Radio feed"
      )
    )
  )
})

const program = Effect.scoped(Effect.gen(function*() {
  const radio = yield* Session.start(Radio, {})
  yield* BrowserHost.attach(Station, radio, document.getElementById("ui")!)
  yield* radio.send(new Tune({ route: "Ridge" }))
  yield* radio.awaitExit
}))
const fiber = Effect.runFork(program.pipe(Effect.provide(Live)))
window.addEventListener("pagehide", () => fiber.interruptUnsafe(), { once: true })
