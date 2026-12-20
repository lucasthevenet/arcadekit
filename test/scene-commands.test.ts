import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema, Stream } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"
import { Story } from "arcadekit/testing"
import { Forecast, Radio, Tune } from "../examples/commands/commands.ts"

it.effect("pure steps describe work and only the committed session starts it", () =>
  Effect.scoped(Effect.gen(function*() {
    const tune = new Tune({ route: "Gorge" })
    Story.start(Radio, {}).send(tune).step().requested("lookout/Forecast").done()
    let calls = 0
    const radio = yield* Session.open(Radio, {}).pipe(Effect.provide(Forecast.toLayer(() =>
      Effect.sync(() => { calls++; return "Fog" }))))
    yield* radio.send(tune)
    assert.equal((yield* radio.step()).state.model.weather, "Tuning…")
    yield* Effect.yieldNow
    assert.equal((yield* radio.step()).state.model.weather, "Fog")
    assert.equal(calls, 1)
  })))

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
      mounts: ({ model }) => ({
        page: !model && Scene.hosted(Page, { props: {} }), empty: model && Scene.hosted(Empty, { props: {} })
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
