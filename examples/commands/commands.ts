import { Effect, Schema, Stream } from "effect"
import { Message, Scene } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"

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

export const Radio = Scene.define({
  name: "Radio",
  model: Schema.Struct({
    route: Schema.Literals(routes), weather: Schema.String, listening: Schema.Boolean, pulse: Schema.Int
  }),
  messages: [Tune, Listen, Report, Pulse]
}).logic({
  init: () => ({ route: "Ridge" as const, weather: "", listening: true, pulse: 0 }),
  update: {
    Tune: ($, { route }) => $.evolve({ route, weather: "Tuning…" }).run(
      forecast(route).pipe(Command.map(({ weather }) => new Report({ weather })))
    ),
    Report: ($, { weather }) => $.evolve({ weather }),
    Listen: ($, { enabled }) => $.evolve({ listening: enabled }),
    Pulse: $ => $.evolve({ pulse: n => n + 1 })
  },
  subscriptions: ({ model }) => [
    model.listening && Subscription.make("station", Stream.tick(400).pipe(Stream.as(new Pulse())))
  ]
})
