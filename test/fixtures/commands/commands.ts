import { Effect, Schema, Stream } from "effect"
import { Input, Message, Scene } from "arcadekit"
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

export const Dial = Input.actions("Dial", {
  Tune: Input.choice({ route: Schema.Literals(routes) }),
  Listen: Input.choice({ enabled: Schema.Boolean })
})
class Opened extends Message.make("Opened") {}
class Report extends Message.make("Report", { weather: Schema.String }) {}
class Pulse extends Message.make("Pulse") {}

const report = (route: Route) => forecast(route).pipe(Command.map(({ weather }) => new Report({ weather })))

/** The station's own beat. One stream, kept alive under a key for as long as the radio listens. */
const station = Stream.tick(400).pipe(Stream.as(new Pulse()))

export const Radio = Scene.local({
  name: "Radio",
  model: Schema.Struct({
    route: Schema.Literals(routes), weather: Schema.String, listening: Schema.Boolean, pulse: Schema.Int
  }),
  input: Dial,
  accepts: [Opened, Report, Pulse]
})
export const RadioLogic = Radio.logic({
  init: $ => {
    // The first forecast is asked for from the moment the radio exists, before anybody has touched the dial.
    $.after("first", 1, new Opened())
    return { route: "Ridge" as const, weather: "", listening: true, pulse: 0 }
  },
  on: {
    Tune: ($, { route }) => $.evolve({ route, weather: "Tuning…" }).run(report(route)),
    Listen: ($, { enabled }) => $.evolve({ listening: enabled }),
    Opened: $ => $.evolve({ weather: "Tuning…" }).run(report($.model.route)),
    Report: ($, { weather }) => $.evolve({ weather }),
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
            .on("click", Dial.Tune({ route })).children(route)
        ),
        h.label(
          h.input.attr("type", "checkbox").checked(model.listening)
            .on("change", ({ checked }) => Dial.Listen({ enabled: checked })),
          "Radio feed"
        )
      )
    )
})
