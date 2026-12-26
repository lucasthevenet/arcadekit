import { Effect, Queue, Schema, Stream } from "effect"
import { Node } from "arcadekit"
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

/** The station's beat, heard for as long as this node is there. */
class Station extends Node.Service<Station>()("Station", {
  make: ({ heard }: { readonly heard: Effect.Effect<void> }) => Node.fork(Stream.runForEach(Stream.tick(400), () => heard))
}) {}

export class Radio extends Node.Service<Radio>()("Radio", {
  make: Effect.fnUntraced(function*() {
    const route = yield* Node.state<Route>("Ridge"), weather = yield* Node.state(""), pulse = yield* Node.state(0)
    const asked = yield* Queue.make<Route>()
    // One owner sends every request, so a newer route replaces the answer of the one before.
    yield* Node.fork(Effect.gen(function*() {
      const owner = yield* Command.open<string>(report => Effect.runSync(weather.set(report)))
      yield* Effect.forever(Effect.flatMap(Queue.take(asked), route =>
        Effect.orDie(owner.run(forecast(route).pipe(Command.map(({ weather }) => weather))))))
    }))
    const tune = Effect.fnUntraced(function*(next: Route) {
      yield* route.set(next)
      yield* weather.set("Tuning…")
      yield* Queue.offer(asked, next)
    })
    const stations = yield* Node.group("Station", Station)
    const listen = (on: boolean) =>
      Effect.andThen(stations.free(), on ? Effect.asVoid(stations.spawn({ heard: pulse.update(n => n + 1) })) : Effect.void)
    // The first forecast is asked for before anybody has touched the dial.
    yield* tune("Ridge")
    yield* listen(true)
    return {
      route: route.get, weather: weather.get, pulse: pulse.get, tune, listen,
      listening: Effect.map(stations.all, all => all.length > 0)
    }
  })
}) {}

export const RadioView = Browser.node(Radio, Effect.fnUntraced(function*(h, radio) {
  const tuned = yield* radio.route, listening = yield* radio.listening
  return h.div(
    h.header(h.h1("Trail Radio"), h.output(listening ? "Radio · " + (yield* radio.pulse) : "Radio off")),
    h.article(
      h.svg.attrs({ viewBox: "0 0 800 300", "aria-hidden": "true" }).children(h.use.attr("href", "#landscape")),
      h.div(h.strong(tuned), h.span(yield* radio.weather))
    ),
    h.nav(
      ...routes.map(route =>
        h.button.attr("aria-pressed", route === tuned ? "true" : "false").on("click", radio.tune(route)).children(route)
      ),
      h.label(
        h.input.attr("type", "checkbox").checked(listening).on("change", ({ checked }) => radio.listen(checked)),
        "Radio feed"
      )
    )
  )
}))
