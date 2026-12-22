import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema, Stream } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"
import { Story } from "arcadekit/testing"
import { Forecast, Radio, RadioView, Tune } from "../examples/commands/commands.ts"

let calls = 0
// Every tick of the tree needs the service its scenes ask for, so the whole run is given one station.
const station = Forecast.toLayer(() =>
  Effect.sync(() => {
    calls++
    return "Fog"
  }))

it.live("a handler describes the work and the committed tick starts it, once", () =>
  Effect.scoped(Effect.gen(function*() {
    const radio = yield* Story.run(RadioView, {})
    const weather = Effect.map(radio.model(Radio), model => model!.weather)
    /** Tick until the reply is in, which is what a host does while the work runs beside it. */
    const reported = Effect.gen(function*() {
      for (let i = 0; i < 100; i++) {
        if ((yield* weather) === "Fog") return i
        yield* Effect.sleep("2 millis")
        yield* radio.tick()
      }
      return assert.fail("the forecast never came back")
    })
    // The radio asks for its own first forecast, so the tick that mounts it has already described one.
    yield* radio.tick()
    assert.equal(yield* weather, "Tuning…")
    yield* reported
    assert.equal(calls, 1)
    // Tuning again asks the station again, and the reply lands on the route that asked for it.
    yield* radio.send(Radio, new Tune({ route: "Gorge" }))
    yield* radio.tick(2)
    yield* reported
    assert.equal(calls, 2)
    assert.equal((yield* radio.model(Radio))!.route, "Gorge")
  }).pipe(Effect.provide(station))))

it.effect("a child owns subscriptions and pending commands until replacement", () =>
  Effect.scoped(Effect.gen(function*() {
    let live = 0
    const active = Effect.acquireRelease(Effect.sync(() => { live++ }), () => Effect.sync(() => { live-- }))
    class Load extends Message.make("Load") {}
    class Hide extends Message.make("Hide") {}
    const Page = Scene.define({ name: "Page", messages: [Load] }).logic({
      update: { Load: $ => $.run(Command.make("wait", Effect.andThen(active, Effect.never))) },
      subscriptions: () => [Subscription.make("feed", Stream.unwrap(Effect.as(active, Stream.never)))]
    })
    const Empty = Scene.define({ name: "Empty" }).logic({})
    const Parent = Scene.define({
      name: "Parent", messages: [Hide], model: Schema.Boolean,
      children: ({ model }) => ({
        page: !model && Scene.child(Page, { props: {} }), empty: model && Scene.child(Empty, { props: {} })
      })
    }).logic({
      init: () => false, update: { Hide: $ => $.set(true) }
    })
    const session = yield* Session.open(Parent, {})
    yield* session.send(Page, new Load())
    yield* session.step()
    yield* Effect.yieldNow
    assert.equal(live, 2)
    yield* session.send(Parent, new Hide())
    assert.equal((yield* session.step()).state.current.name, "Empty")
    yield* Effect.yieldNow
    assert.equal(live, 0)
    yield* session.stop
    assert.equal(live, 0)
  })))
