import { Effect } from "effect"
import { Command, Subscription } from "arcadekit/commands"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Forecast, forecast, RadioView, type Route } from "./fixtures/commands/commands.ts"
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

/** It sends a request when it is asked to, and then notes that it did. */
class Weather extends Node.Service<Weather>()("Weather", {
  make: Effect.fnUntraced(function*() {
    const sent = yield* Node.state(false), asked = yield* Node.signal()
    const send = Effect.gen(function*() {
      const owner = yield* Command.open<unknown>(() => {})
      yield* Effect.orDie(owner.run(forecast("Marsh")))
    })
    yield* Node.connect(asked, () => Effect.andThen(Node.fork(send), sent.set(true)))
    return { ask: asked.emit() }
  })
}) {}
const WeatherView = Browser.node(Weather, (h, { ask }) => h.button.on("click", ask).children("Ask"))
// @ts-expect-error changing state after a command must retain its service
Effect.runPromise(Effect.scoped(Story.run(WeatherView, {})))
