import { Effect, Schema, Stream } from "effect"
import { Message, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Command } from "arcadekit/commands"

export const routes = ["Marsh", "Ridge", "Gorge"] as const
export type Route = typeof routes[number]
export class Forecast extends Command.Service<Forecast>()("lookout/Forecast", {
  args: { route: Schema.Literals(routes) }, success: Schema.String, error: Schema.Literal("Offline")
}) {}
export const Live = Forecast.toLayer(({ route }) => Effect.gen(function*() {
  yield* Effect.sleep(route === "Marsh" ? 800 : 160)
  if (route === "Gorge") return yield* Effect.fail("Offline" as const)
  return route === "Marsh" ? "Light fog · 13 °C" : "Clear skies · 19 °C"
}))
export function forecast(route: Route) {
  return Forecast.make({ route }).pipe(
    Command.latest("route"),
    Command.match({
      onSuccess: weather => ({ route, weather }),
      onFailure: reason => ({ route, weather: reason })
    })
  )
}

export class Tune extends Message.make("Tune", { input: { route: Schema.Literals(routes) } }) {}
export class Listen extends Message.make("Listen", { input: { enabled: Schema.Boolean } }) {}
class Report extends Message.make("Report", { input: { weather: Schema.String } }) {}
class Pulse extends Message.make("Pulse") {}

/** The station's own beat. One stream, kept alive under a key for as long as the radio listens. */
const station = Stream.tick(400).pipe(Stream.as(new Pulse()))

export const Radio = Scene.local({
  name: "Radio",
  model: Schema.Struct({
    route: Schema.Literals(routes), weather: Schema.String, listening: Schema.Boolean, pulse: Schema.Int
  }),
  messages: [Tune, Listen, Report, Pulse]
})
export const RadioLogic = Radio.logic({
  init: $ => {
    // The first forecast is asked for from the moment the radio exists, which no handler of its own could do.
    $.after("first", 1, new Tune({ route: "Ridge" }))
    return { route: "Ridge" as const, weather: "", listening: true, pulse: 0 }
  },
  update: {
    Tune: ($, { route }) =>
      $.evolve({ route, weather: "Tuning…" }).run(
        forecast(route).pipe(Command.map(({ weather }) => new Report({ weather })))
      ),
    Report: ($, { weather }) => $.evolve({ weather }),
    Listen: ($, { enabled }) => $.evolve({ listening: enabled }),
    Pulse: $ => $.evolve({ pulse: n => n + 1 })
  },
  // A key that already runs keeps its feed, so asking for it on every tick is how a scene says what it wants open.
  step: $ => $.model.listening ? $.watch("station", station) : $.unwatch("station")
})

export const RadioView = Browser.scene(RadioLogic).make({
  view: (h, model) =>
    h.div(
      h.header(h.h1("Trail Radio"), h.output(model.listening ? "Radio · " + model.pulse : "Radio off")),
      h.article(
        h.svg.attrs({ viewBox: "0 0 800 300", "aria-hidden": "true" }).children(h.use.attr("href", "#landscape")),
        h.div(h.strong(model.route), h.span(model.weather))
      ),
      h.nav(
        ...routes.map(route =>
          h.button.attr("aria-pressed", route === model.route ? "true" : "false")
            .on("click", new Tune({ route })).children(route)
        ),
        h.label(
          h.input.attr("type", "checkbox").checked(model.listening)
            .on("change", ({ checked }) => new Listen({ enabled: checked })),
          "Radio feed"
        )
      )
    )
})
