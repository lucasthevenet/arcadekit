/** `Input.layer` and `Input.layerSeats`: what a page is given, and what is wrong with it. */
import { assert, describe, it } from "@effect/vitest"
import { Effect, Logger } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
const Letters = Input.bind(Pad, { Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], Jump: [Input.key("Space"), Input.pad("South")] })
const Arrows = Input.bind(Pad, { Run: [Input.keys("ArrowLeft", "ArrowRight")], Jump: [Input.key("Enter"), Input.pad("South")] })
const Ui = Input.actions("Ui", { Help: Input.button() })
const UiKeys = Input.bind(Ui, { Help: [Input.key("KeyH")] })

/** Who pressed what, and what a settings screen of each seat would list. */
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const heard = yield* Node.state<readonly string[]>([])
    for (const action of [Pad.Jump, Ui.Help]) {
      for (const by of yield* Seat.all) yield* Node.connect(Seat.of(by).pressed(action), () => heard.update(all => [...all, `${by} ${action.id}`]))
    }
    return { heard: heard.get, keys: yield* Seat.of(Seat.first).bindings }
  })
}) {}
const PageView = Browser.node(Page, h => h.p("page"))
const opened = Story.run(PageView)
type Open = Effect.Success<typeof opened>
const heard = (story: Open) => story.read(page => page.heard)

describe("Input.layer", () => {
  it.effect("adds up with another one, and gives its seat every gamepad", Effect.fnUntraced(function*() {
    const story = yield* opened.pipe(Effect.provide([Input.layer(UiKeys), Input.layer(Letters)]))
    yield* story.tap(0, Input.key("KeyH"))
    yield* story.tap(0, Input.pad("South"))
    assert.deepEqual(yield* heard(story), ["0 Ui.Help", "0 Pad.Jump"])
    assert.deepEqual((yield* story.read(page => Effect.succeed(page.keys.actions))).map(({ id }) => id).sort(), ["Pad.Jump", "Pad.Run", "Ui.Help"])
  }))

  it("refuses what nobody could decide", () => {
    assert.throws(() => Input.layer(Letters, Arrows), /Pad.Run is bound twice for one seat/)
    const Other = Input.actions("Pad", { Jump: Input.button() })
    assert.throws(() => Input.layer(Letters, Input.bind(Other, { Jump: [] })), /Two groups declare Pad.Jump/)
    assert.throws(() => Input.layerSeats([{ controls: [Letters, Letters] }]), /Pad.Run is bound twice for one seat/)
    assert.throws(() => Input.layerSeats([{ controls: [Letters], pad: -1 }]), RangeError)
  })
})

describe("Input.layerSeats", () => {
  it.effect("gives each seat its own table", Effect.fnUntraced(function*() {
    const story = yield* opened.pipe(Effect.provide(Input.layerSeats([{ controls: [Letters, UiKeys] }, { controls: [Arrows, UiKeys] }])))
    yield* story.tap(0, Input.key("Space"))
    assert.deepEqual(yield* heard(story), ["0 Pad.Jump"])
    yield* story.tap(1, Input.key("Enter"))
    assert.deepEqual(yield* heard(story), ["0 Pad.Jump", "1 Pad.Jump"])
    // A gamepad without an owner is everybody's.
    yield* story.tap(1, Input.pad("South"))
    assert.deepEqual((yield* heard(story)).slice(2), ["0 Pad.Jump", "1 Pad.Jump"])
  }))

  it.effect("says so when another layer counts the seats differently", Effect.fnUntraced(function*() {
    const logged: string[] = [], logger = Logger.make(({ message }) => { logged.push(String(message)) })
    const own = { controls: [Letters] }, run = (ui: typeof other) => Effect.provide(opened, [Input.layerSeats([own, own]), ui, Logger.layer([logger])])
    const other = Input.layer(UiKeys)
    yield* run(Input.layerSeats([{ controls: [UiKeys] }, { controls: [UiKeys] }]))
    assert.deepEqual(logged, [])
    yield* run(other)
    assert.deepEqual(logged, [
      "This machine has 2 seats, and a layer has Ui.Help for 1. Give each seat its controls in one `Input.layerSeats`"
    ])
  }))
})
