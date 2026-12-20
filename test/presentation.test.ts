import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Presentation } from "arcadekit/ui"

it.effect("dispatches the original message to the producing sibling and detaches without stopping it", () =>
  Effect.scoped(Effect.gen(function*() {
    class Tap extends Message.player("Tap") {}
    const Button = Scene.define({ name: "Button", messages: [Tap], model: Schema.Int }).logic({
      init: () => 0,
      update: { Tap: $ => $.set($.model + 1) }
    })
    const Root = Scene.define({
      name: "Root",
      mounts: () => ({
        a: Scene.hosted(Button, { props: {} }),
        b: Scene.hosted(Button, { props: {} })
      })
    }).logic({})
    const live = yield* Session.open(Root, {})
    let press!: () => void
    let latest!: Presentation.Snapshot
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Presentation.attach(Root, live, (initial, send) => Effect.sync(() => {
        latest = initial
        press = () => send({ _tag: "@arcadekit/dispatch", id: initial.children.get("b")!.id, message: new Tap() })
        return { setProps: (s: Presentation.Snapshot) => { latest = s } }
      }))
      press()
      yield* Effect.yieldNow
      const frame = yield* live.step()
      assert.deepEqual(frame.state.scenes.slice(1).map(s => s.state.model), [0, 1])
      yield* Effect.yieldNow
      assert.equal(latest.children.get("b")!.state, frame.state.scenes[2]!.state)
    }))
    press()
    yield* Effect.yieldNow
    assert.deepEqual((yield* live.step()).state.scenes.slice(1).map(s => s.state.model), [0, 1])
  })))
