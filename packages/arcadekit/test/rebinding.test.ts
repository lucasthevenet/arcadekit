/** Exchanging one key for another: what stays, who gets the old key, and what is saved. */
import { Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { assert, describe, it } from "@effect/vitest"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", {
  Run: Input.axis(),
  Look: Input.axis(),
  Jump: Input.button(),
  Fire: Input.button(),
  Duck: Input.button(), Slide: Input.button(),
  Touch: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.2 })],
  Look: [Input.padAxis("RightX"), Input.pointer("x")],
  Jump: [Input.key("Space"), Input.pad("South"), Input.pointerDown()],
  Fire: [Input.key("KeyF"), Input.pad("West")],
  Duck: [Input.key("KeyC")],
  Slide: [Input.key("KeyC")],
  Touch: [Input.pointerDown({ device: "touch" })]
})
const Menu = Input.actions("Menu", { Confirm: Input.button() })
const MenuKeys = Input.bind(Menu, { Confirm: [Input.key("Space"), Input.pad("South")] })

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const heard = yield* Node.state<readonly string[]>([])
    for (const action of [Pad.Jump, Pad.Fire, Pad.Duck, Pad.Slide, Menu.Confirm]) {
      yield* Node.connect(Seat.of(Seat.first).pressed(action), () => heard.update(all => [...all, action.id]))
    }
    return { keys: yield* Seat.of(Seat.first).bindings, other: yield* Seat.of(Seat.Id.make(1)).bindings, heard: heard.get }
  })
}) {}
const open = Story.run(Browser.node(Page, h => h.p("page"))).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, MenuKeys] }, { controls: [PadKeys, MenuKeys] }])))
type Open = Effect.Success<typeof open>
const labels = (story: Open) => Effect.map(
  story.read(({ keys }) => Effect.forEach(keys.actions, action => Effect.map(keys.label(action), label => [action.id, label] as const))),
  all => Object.fromEntries(all) as Record<string, string>)
/** What differs from the start. */
const differs = Effect.fnUntraced(function*(story: Open) {
  const now = yield* labels(story)
  return Object.fromEntries(Object.entries(now).filter(([id, label]) => declared[id] !== label))
})
const declared: Record<string, string> = {
  "Pad.Run": "KeyA/KeyD Axis 0".replace(/Key/g, ""), "Pad.Look": "Axis 2 Pointer X", "Pad.Jump": "Space Pad 0 Click 0", "Pad.Fire": "F Pad 2",
  "Pad.Duck": "C", "Pad.Slide": "C", "Pad.Touch": "Tap", "Menu.Confirm": "Space Pad 0"
}
/** Run something of the bindings, in the node that offers them. */
const run = <A>(story: Open, what: (keys: Input.Bindings) => Effect.Effect<A>) => Effect.gen(function*() {
  let answer = Option.none<A>()
  yield* story.click(Page, ({ keys }) => Effect.map(what(keys), it => void (answer = Option.some(it))))
  yield* story.tick()
  return Option.getOrThrow(answer)
})
const slot = (keys: Input.Bindings, action: Input.Action, at: number) => Effect.map(keys.slots(action), all => all[at]!)
const listen = (story: Open, action: Input.Action, at: number) => run(story, keys => Effect.flatMap(slot(keys, action, at), keys.listen))
const waits = (story: Open) => Effect.map(story.read(({ keys }) => keys.listening), action => action?.id ?? null)

describe("a key that is exchanged", () => {
  it.effect("leaves the other keys of its action, and the other seat", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.deepEqual(yield* labels(story), declared)
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyK"))))
    assert.deepEqual(yield* differs(story), { "Pad.Jump": "K Pad 0 Click 0" })
    assert.strictEqual(yield* story.read(({ other }) => other.label(Pad.Jump)), "Space Pad 0 Click 0")
    yield* story.tap(0, Input.key("KeyK"))
    yield* story.tap(0, Input.key("Space"))
    yield* story.tap(0, Input.pad("South"))
    // Another group may have the same key, so Space still confirms.
    assert.deepEqual(yield* story.read(page => page.heard), ["Pad.Jump", "Menu.Confirm", "Pad.Jump", "Menu.Confirm"])
  }))

  it.effect("is one end of an axis, or its stick", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Run, Input.key("KeyA"), Input.key("KeyQ"))))
    assert.deepEqual(yield* differs(story), { "Pad.Run": "Q/D Axis 0" })
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Run, Input.key("KeyQ"), Input.key("KeyD"))))
    assert.deepEqual(yield* differs(story), { "Pad.Run": "D/Q Axis 0" })
    // The other stick had no dead zone and gets none, and the one here keeps its own.
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Run, Input.padAxis("LeftX"), Input.padAxis("RightX"))))
    const sources = (action: Input.Action) => story.read(({ keys }) => Effect.map(keys.slots(action), all => all.map(({ source }) => source)))
    assert.deepEqual(yield* sources(Pad.Run), [Input.key("KeyD"), Input.key("KeyQ"), Input.padAxis("RightX", { deadZone: 0.2 })])
    assert.deepEqual(yield* sources(Pad.Look), [Input.padAxis("LeftX")])
    assert.equal((yield* differs(story))["Pad.Look"], "Axis 0 Pointer X")
  }))

  it.effect("goes to whatever in the group had the new one", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyF"))))
    assert.deepEqual(yield* differs(story), { "Pad.Jump": "F Pad 0 Click 0", "Pad.Fire": "Space Pad 2" })
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Jump, Input.key("KeyF"), Input.key("KeyA"))))
    assert.deepEqual(yield* differs(story), { "Pad.Jump": "A Pad 0 Click 0", "Pad.Fire": "Space Pad 2", "Pad.Run": "F/D Axis 0" })
    // Both that share a key get the one it is exchanged for.
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Fire, Input.key("Space"), Input.key("KeyC"))))
    assert.deepEqual(yield* story.read(({ keys }) => Effect.all([keys.label(Pad.Duck), keys.label(Pad.Slide)])), ["Space", "Space"])
  }))

  it.effect("may be the key of another group, which keeps it", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.isTrue(yield* run(story, keys => keys.change(Pad.Duck, Input.key("KeyC"), Input.pad("South"))))
    assert.deepEqual(yield* differs(story), { "Pad.Duck": "Pad 0", "Pad.Jump": "Space C Click 0" })
  }))

  it.effect("stays when one of the two cannot take the other", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.isFalse(yield* run(story, keys => keys.change(Pad.Jump, Input.key("KeyZ"), Input.key("KeyK"))))
    // An end of an axis takes no gamepad button and no mouse button.
    assert.isFalse(yield* run(story, keys => keys.change(Pad.Jump, Input.pad("South"), Input.key("KeyA"))))
    assert.isFalse(yield* run(story, keys => keys.change(Pad.Jump, Input.pointerDown(), Input.key("KeyA"))))
    const any: Input.Action = Pad.Run
    assert.isFalse(yield* run(story, keys => keys.change(any, Input.key("KeyA"), Input.pad("South"))))
    assert.deepEqual(yield* differs(story), {})
  }))
})

describe("a slot", () => {
  it.effect("is there for each key, each end and each stick, and says who shares it", Effect.fnUntraced(function*() {
    const story = yield* open
    const all = yield* story.read(({ keys }) => Effect.map(Effect.forEach(keys.actions, keys.slots), all =>
      all.flat().map(({ action, end, label, listening, shared }) => [action.id, end ?? 0, label, listening, shared.map(({ id }) => id)])))
    assert.deepEqual(all, [
      ["Pad.Run", -1, "A", false, []], ["Pad.Run", 1, "D", false, []], ["Pad.Run", 0, "Axis 0", false, []], ["Pad.Look", 0, "Axis 2", false, []],
      ["Pad.Jump", 0, "Space", false, []], ["Pad.Jump", 0, "Pad 0", false, []], ["Pad.Jump", 0, "Click 0", false, []],
      ["Pad.Fire", 0, "F", false, []], ["Pad.Fire", 0, "Pad 2", false, []],
      ["Pad.Duck", 0, "C", false, ["Pad.Slide"]], ["Pad.Slide", 0, "C", false, ["Pad.Duck"]],
      ["Menu.Confirm", 0, "Space", false, []], ["Menu.Confirm", 0, "Pad 0", false, []]
    ])
  }))

  it.effect("listens to its own device, and a key of the other one ends that", Effect.fnUntraced(function*() {
    const story = yield* open
    const answer = Effect.fnUntraced(function*(action: Input.Action, at: number, ...taps: Parameters<Open["tap"]>[1][]) {
      yield* listen(story, action, at)
      assert.strictEqual(yield* waits(story), action.id)
      const found = yield* story.read(({ keys }) => keys.slots(action))
      assert.deepEqual(found.map(({ listening }) => listening), found.map((_, nth) => nth === at))
      for (const tap of taps) yield* story.tap(0, tap)
      return [yield* differs(story), yield* waits(story)]
    })
    // Here a mouse and a stick say nothing, and a gamepad button ends it.
    assert.deepEqual(yield* answer(Pad.Run, 0, Input.pointerDown(), Input.padAxis("RightY")), [{}, "Pad.Run"])
    yield* story.tap(0, Input.pad("South"))
    assert.deepEqual([yield* differs(story), yield* waits(story)], [{}, null])
    assert.deepEqual(yield* answer(Pad.Jump, 1, Input.key("KeyK")), [{}, null])
    assert.deepEqual(yield* answer(Pad.Run, 2, Input.padAxis("RightY")), [{ "Pad.Run": "A/D Axis 3" }, null])
    assert.deepEqual(yield* answer(Pad.Jump, 1, Input.pad("North")), [{ "Pad.Run": "A/D Axis 3", "Pad.Jump": "Space Pad 3 Click 0" }, null])
    // A key has no use for the place of a mouse button of an axis, and a button takes either.
    assert.deepEqual(yield* answer(Pad.Duck, 0, Input.pointerDown("Right")), [
      { "Pad.Run": "A/D Axis 3", "Pad.Jump": "Space Pad 3 Click 0", "Pad.Duck": "Click 2" }, null
    ])
    assert.deepEqual(yield* story.read(page => page.heard), [])
  }))

  it.effect("waits on for a key that cannot be exchanged, until it is told not to", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* listen(story, Pad.Jump, 2)
    yield* story.tap(0, Input.key("KeyA")) // An end of the axis would get the mouse.
    assert.strictEqual(yield* waits(story), "Pad.Jump")
    yield* run(story, keys => keys.cancel)
    assert.isNull(yield* waits(story))
    yield* story.tap(0, Input.key("KeyF"))
    assert.deepEqual([yield* differs(story), yield* story.read(page => page.heard)], [{}, ["Pad.Fire"]])
  }))

  it.effect("is not needed to give a button one more key", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* run(story, keys => keys.listen(Pad.Jump))
    yield* story.tap(0, Input.key("KeyF")) // Fire has it, and there is nothing to give for it.
    assert.strictEqual(yield* waits(story), "Pad.Jump")
    yield* story.tap(0, Input.key("KeyK"))
    assert.deepEqual([yield* differs(story), yield* waits(story)], [{ "Pad.Jump": "Space Pad 0 Click 0 K" }, null])
  }))
})

describe("a preset", () => {
  const LeftHanded = Input.bind(Pad, {
    Run: [Input.keys("KeyJ", "KeyL")], Look: [], Jump: [Input.key("KeyI")], Fire: [Input.key("KeyF"), Input.pad("West")],
    Duck: [Input.key("KeyK")], Slide: [Input.key("KeyC")], Touch: []
  })
  const taken = { "Pad.Run": "J/L", "Pad.Look": "none", "Pad.Jump": "I", "Pad.Duck": "K", "Pad.Touch": "none" }

  it.effect("replaces what the player changed in its group, and leaves the other groups and the other seat", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* run(story, keys => keys.change(Pad.Slide, Input.key("KeyC"), Input.key("KeyV")))
    yield* run(story, keys => keys.change(Menu.Confirm, Input.key("Space"), Input.key("Enter")))
    yield* run(story, keys => keys.use(LeftHanded))
    assert.deepEqual(yield* differs(story), { ...taken, "Menu.Confirm": "Enter Pad 0" })
    assert.strictEqual(yield* story.read(({ other }) => other.label(Pad.Jump)), "Space Pad 0 Click 0")
    yield* story.tap(0, Input.key("KeyI"))
    assert.deepEqual(yield* story.read(page => page.heard), ["Pad.Jump"])
    yield* run(story, keys => keys.reset(Pad.Jump))
    assert.deepEqual(yield* differs(story), { ...Object.fromEntries(Object.entries(taken).filter(([id]) => id !== "Pad.Jump")), "Menu.Confirm": "Enter Pad 0" })
    yield* run(story, keys => keys.use(PadKeys))
    assert.deepEqual(yield* differs(story), { "Menu.Confirm": "Enter Pad 0" })
  }))
})

describe("the keys of a seat", () => {
  it.effect("go back for one action, and whoever took them gives them back", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* run(story, keys => keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyF")))
    yield* run(story, keys => keys.change(Pad.Duck, Input.key("KeyC"), Input.key("KeyV")))
    assert.deepEqual(yield* differs(story), { "Pad.Jump": "F Pad 0 Click 0", "Pad.Fire": "Space Pad 2", "Pad.Duck": "V" })
    yield* run(story, keys => keys.reset(Pad.Jump))
    assert.deepEqual(yield* differs(story), { "Pad.Duck": "V" })
    // Slide has this key by its own declaration.
    yield* run(story, keys => keys.reset(Pad.Duck))
    assert.deepEqual(yield* differs(story), {})
    yield* run(story, keys => keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyF")))
    yield* run(story, keys => keys.reset())
    assert.deepEqual(yield* differs(story), {})
  }))

  const kept = Layer.provideMerge(Input.layerStore({ key: "keys" }), KeyValueStore.layerMemory)
  it.effect("are saved with only what differs, and are there again after a reload", () => Effect.gen(function*() {
    const store = yield* KeyValueStore.KeyValueStore
    const saved = Effect.map(store.get("keys"), text => JSON.parse(text!) as unknown)
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* open
      yield* run(story, keys => keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyF")))
      yield* run(story, keys => keys.change(Pad.Fire, Input.key("Space"), Input.key("KeyG")))
    }))
    assert.deepEqual(yield* saved, [
      { action: "Pad.Jump", sources: [Input.key("KeyF"), Input.pad("South"), Input.pointerDown()], seat: 0 },
      { action: "Pad.Fire", sources: [Input.key("KeyG"), Input.pad("West")], seat: 0 }
    ])
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* open
      yield* story.tick()
      assert.deepEqual(yield* differs(story), { "Pad.Jump": "F Pad 0 Click 0", "Pad.Fire": "G Pad 2" })
      yield* run(story, keys => keys.change(Pad.Fire, Input.key("KeyG"), Input.key("KeyF")))
      yield* run(story, keys => keys.change(Pad.Jump, Input.key("KeyG"), Input.key("Space")))
    }))
    assert.deepEqual(yield* saved, []) // Everything is as declared again.
  }).pipe(Effect.provide(kept)))

  it.effect("are the declared ones where nothing that was saved fits", () => Effect.gen(function*() {
    const store = yield* KeyValueStore.KeyValueStore
    // Listening for a key of an axis saved this before.
    yield* store.set("keys", JSON.stringify([
      { action: "Pad.Run", sources: [Input.key("KeyQ")], seat: 0 }, { action: "Pad.Fire", sources: [], seat: 0 },
      { action: "Pad.Jump", sources: [Input.keys("KeyA", "KeyD"), Input.key("KeyK")], seat: 0 }
    ]))
    const story = yield* open
    yield* story.tick()
    assert.deepEqual(yield* differs(story), { "Pad.Fire": "none", "Pad.Jump": "K" })
  }).pipe(Effect.scoped, Effect.provide(kept)))
})
