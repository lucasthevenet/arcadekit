import { Effect, Schema } from "effect"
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
