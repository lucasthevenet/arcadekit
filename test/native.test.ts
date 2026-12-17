import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import * as Native from "@arcadekit/native/Native"
import * as UI from "@effect/ui-native/Native"
import * as Fabric from "@effect/ui-native/NativeHost"
import { Deferred, Effect, Schema } from "effect"
import { Renderer } from "effect/ui"
import { Action, Scene, Session } from "arcadekit"
import { Presentation } from "arcadekit/ui"
import { fabricDouble } from "./fabric-double.ts"

class Boost extends Action.player("Boost") {}
const Arena = Scene.define({ name: "Arena", actions: [Boost], model: Schema.Int }).logic({
  init: () => 0, update: { Boost: $ => $.set($.model + 1) }
})
const Rally = Scene.define({
  name: "Rally", children: () => ({ arena: Scene.child(Arena, { props: {} }) })
}).logic({})
const MobileArena = Native.scene(Arena).make({
  view: h => h.view(
    h.viewport((node, frame) => node.text("Boosts " + frame.model)),
    h.view.props({ accessible: true, role: "button", accessibilityLabel: "Boost" })
      .on("press", new Boost()).children(h.text("Boost"))
  )
})
const MobileRally = Native.scene(Rally).make({
  view: h => h.view(h.children.arena(MobileArena))
})

it.effect("Fabric input produces the same 120 checkpoints as headless input", () =>
  Effect.scoped(Effect.gen(function*() {
    const native = yield* Session.open(Rally, {})
    const headless = yield* Session.open(Rally, {})
    const fabric = fabricDouble()
    yield* Effect.scoped(Effect.gen(function*() {
      const ready = yield* Deferred.make<void>()
      const device = yield* UI.Device
      const made = Fabric.make({
        ui: fabric.ui, rootTag: 1, device,
        onCommit: () => Deferred.doneUnsafe(ready, Effect.void)
      })
      yield* Presentation.attach(MobileRally.logic, native, (props, onEmit) =>
        Renderer.mount(MobileRally.component, props, made.root, { onEmit }).pipe(
          Effect.provideService(UI.Host, made.operations),
          Effect.provide(Renderer.layer(made.host))
        ))
      yield* Deferred.await(ready)
      for (let tick = 1; tick <= 120; tick++) {
        if (tick === 1 || tick === 60) {
          fabric.press("Boost")
          yield* headless.player(Arena).send(new Boost())
          yield* Effect.yieldNow
        }
        yield* native.step()
        yield* headless.step()
        assert.equal(yield* native.checkpoint, yield* headless.checkpoint)
      }
      yield* Effect.yieldNow
      assert.ok(fabric.text().includes("Boosts 2"))
    }))
    assert.equal(fabric.nodes.length, 0)
    assert.equal((yield* native.step()).state.tick, 121)
  })))
