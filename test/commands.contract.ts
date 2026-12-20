import { Effect } from "effect"
import { Command, Subscription } from "arcadekit/commands"
import { Message, Scene, Session } from "arcadekit"
import { Radio, Forecast, forecast, type Route } from "../examples/commands/commands.ts"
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

// @ts-expect-error opening Radio requires Forecast
Effect.runPromise(Effect.scoped(Session.open(Radio, {})))

class RequestWeather extends Message.make("RequestWeather") {}
const Weather = Scene.define({ name: "Weather", messages: [RequestWeather] }).logic({
  update: {
    RequestWeather: $ => $.run(forecast("Marsh").pipe(Command.map(() => undefined))).set({})
  }
})
// @ts-expect-error chaining a model update after a command must retain its service
Effect.runPromise(Effect.scoped(Session.open(Weather, {})))
