import { Effect } from "effect"
import { Command, Subscription } from "arcadekit/commands"
import { Message, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Forecast, forecast, RadioView, type Route } from "../examples/commands/commands.ts"
declare const owner: Command.Owner<{ route: Route; weather: string }>
const job: Effect.Effect<string, Command.Full | Command.Closed, Forecast> = owner.run(forecast("Marsh"))
void job
// @ts-expect-error the service still needs an implementation
Effect.runPromise(job)
// @ts-expect-error command failures must be handled before dispatch
owner.run(Forecast.make({ route: "Marsh" }))
// @ts-expect-error unsupported route
forecast("Bridge")
// @ts-expect-error wrong response
Forecast.toLayer(() => Effect.succeed(1))
// @ts-expect-error cannot deliver unrelated messages
owner.run(Command.make("number", Effect.succeed(1)))
// @ts-expect-error subscriptions produce messages through a stream
Subscription.make("room", Effect.succeed("hello"))

// @ts-expect-error running the radio requires Forecast
Effect.runPromise(Effect.scoped(Story.run(RadioView, {})))

class RequestWeather extends Message.make("RequestWeather") {}
const Weather = Scene.local({ name: "Weather", messages: [RequestWeather] })
const WeatherView = Browser.scene(Weather.logic({
  update: {
    RequestWeather: $ => $.run(forecast("Marsh").pipe(Command.map(() => undefined))).set({})
  }
})).make({ view: h => h.div("weather") })
// @ts-expect-error chaining a model update after a command must retain its service
Effect.runPromise(Effect.scoped(Story.run(WeatherView, {})))
