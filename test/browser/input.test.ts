/** Physical devices through a mounted host: pointers that leave the game, two thumbs, gamepads, and what unmounting gives back. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Schema, Scope } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Input, Message, Player, Scene } from "arcadekit"
import { Browser, Canvas, Renderer } from "arcadekit/browser"
import { Three } from "@arcadekit/three"

const left = { x: 0, y: 0, width: 0.5, height: 1 }
const Pad = Input.actions("Devices", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD")]),
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Drag: Input.button([Input.press({ device: "mouse", surface: true })]),
  Zoom: Input.axis([Input.wheel("y")]),
  Near: Input.axis([Input.pointer("x", { zone: left })]),
  Far: Input.axis([Input.pointer("x", { zone: { ...left, x: 0.5 } })]),
  Stick: Input.axis([Input.pointer("x", { zone: left, hover: false })]),
  Walk: Input.axis([Input.padAxis("LeftX")]),
  Jump: Input.button([Input.pad("South")])
})

const Read = Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.Boolean]))
/** It writes down what it hears, so a test reads the tick it just ran and not the next picture of it. */
const Probe = Scene.local({
  name: "Probe", input: Pad, model: Schema.Struct({ heard: Read, jumps: Schema.Int, turned: Schema.Finite })
})
const ProbeLogic = Probe.logic({
  init: () => ({ heard: {}, jumps: 0, turned: 0 }),
  on: { Jump: $ => $.evolve({ jumps: n => n + 1 }) },
  step: $ => $.evolve({ heard: () => ({ ...$.input }), turned: n => n + $.input.Zoom })
})
const Field = Canvas.scene(ProbeLogic).make({
  size: [400, 200], view: h => h.rect("field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
})
const ProbeView = Browser.scene(ProbeLogic).make({
  view: (h, model) => h.div.attrs({ "data-steer": String(model.heard["Steer"] ?? 0) }).children(h.viewport(Field))
})

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px"
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

/** A handle a test ticks by hand, so nothing here waits for a display. */
const opened = Effect.gen(function*() {
  const element = yield* mount
  const handle = yield* Browser.attach(ProbeView, element, { actions: [Pad] })
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("canvas")?.style.touchAction).toBe("none")))
  const model = () => {
    for (const [path, { model }] of handle.shell.snapshots()) if (path.endsWith("/Probe")) return model as { readonly heard: typeof Read.Type; readonly jumps: number; readonly turned: number }
    throw new Error("no probe")
  }
  return { element, model, frame: Effect.map(handle.tick, () => model().heard) }
})

const send = (method: "Input.dispatchMouseEvent" | "Input.dispatchTouchEvent", params: object) =>
  Effect.promise(() => cdp().send(method, params as never))

afterEach(() => { vi.restoreAllMocks() })

it.live("a drag that leaves the game still steers, and ends wherever the button is let go", () => Effect.gen(function*() {
  const { frame } = yield* opened
  yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 150 })
  yield* send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, x: 100, y: 150 })
  expect(yield* frame).toMatchObject({ X: -0.5, Drag: true })
  yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: 500, y: 320 })
  expect(yield* frame).toMatchObject({ X: 1, Drag: true })
  yield* send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: 500, y: 320 })
  expect(yield* frame).toMatchObject({ Drag: false })
}))

it.live("a turn of the wheel lasts one tick", () => Effect.gen(function*() {
  const { element, frame, model } = yield* opened
  yield* Effect.promise(async () => {
    const scrolled = new Promise<void>(resolve => element.addEventListener("wheel", () => resolve(), { once: true }))
    await cdp().send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 300, y: 50, deltaX: 0, deltaY: -75 })
    await scrolled
  })
  expect((yield* frame)["Zoom"]).toBe(-0.75)
  expect((yield* frame)["Zoom"]).toBe(0)
  expect(model().turned).toBe(-0.75)
}))

it.live("two thumbs keep their own sticks until they lift", () => Effect.gen(function*() {
  const { frame } = yield* opened
  const touch = (type: "touchStart" | "touchMove" | "touchCancel", ...touchPoints: { x: number; y: number; id: number }[]) =>
    send("Input.dispatchTouchEvent", { type, touchPoints })
  yield* touch("touchStart", { x: 50, y: 40, id: 1 }, { x: 350, y: 80, id: 2 })
  expect(yield* frame).toMatchObject({ Near: -0.5, Far: 0.5 })
  yield* touch("touchMove", { x: 250, y: 80, id: 1 }, { x: 250, y: 150, id: 2 })
  expect(yield* frame).toMatchObject({ Near: 1, Far: -0.5 })
  yield* touch("touchCancel")
  yield* frame
  expect(yield* frame).toMatchObject({ Near: 0, Far: 0 })
}))

it.live("an on-screen stick waits for a press while a mouse rests over it", () => Effect.gen(function*() {
  const { frame } = yield* opened
  yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 50, y: 40 })
  expect(yield* frame).toMatchObject({ Stick: 0, Near: -0.5 })
  yield* send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, x: 50, y: 40 })
  expect(yield* frame).toMatchObject({ Stick: -0.5 })
  yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: 150, y: 40 })
  expect(yield* frame).toMatchObject({ Stick: 0.5 })
  yield* send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: 150, y: 40 })
  expect(yield* frame).toMatchObject({ Stick: 0, Near: 0.5 })
  yield* send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 50, y: 40, id: 1 }] })
  expect(yield* frame).toMatchObject({ Stick: -0.5 })
  yield* send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  expect(yield* frame).toMatchObject({ Stick: 0 })
}))

const pad = (x: number, pressed: boolean): Gamepad => ({
  id: "test", index: 0, connected: true, mapping: "standard", timestamp: performance.now(), hapticActuators: [],
  axes: [x], buttons: [{ pressed, touched: pressed, value: Number(pressed) }],
  vibrationActuator: { playEffect: async () => "complete", reset: async () => "complete", pulse: async () => true }
})

it.live("a gamepad button held through a lost focus does not press again, and unplugging lets go", () => Effect.gen(function*() {
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([pad(0, false)])
  const { frame, model } = yield* opened
  pads.mockReturnValue([pad(-0.75, true)])
  expect(yield* frame).toMatchObject({ Walk: -0.75, Jump: true })
  expect(model().jumps).toBe(1)
  window.dispatchEvent(new Event("blur"))
  yield* frame
  yield* frame
  expect(model().jumps).toBe(1)
  pads.mockReturnValue([null])
  expect(yield* frame).toMatchObject({ Walk: 0, Jump: false })
}))

it.live("the button that opened a rebind is not its answer", () => Effect.gen(function*() {
  const element = yield* mount
  const Setup = Scene.local({ name: "Setup", input: { Jump: Pad.Jump } })
  const SetupLogic = Setup.logic({
    uses: [Input.Bindings],
    on: { Jump: $ => $.send(Input.Bindings, new Input.Listen({ seat: 0, action: Pad.Jump.id })) }
  })
  const SetupView = Browser.scene(SetupLogic).make({
    view: h => h.p(h.get(Input.Bindings).listening ? "listening" : h.get(Input.Bindings).label(0, Pad.Jump))
  })
  const two = (south: boolean, east: boolean): Gamepad => ({
    ...pad(0, south), buttons: [south, east].map(pressed => ({ pressed, touched: pressed, value: Number(pressed) }))
  })
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([two(false, false)])
  yield* Effect.forkScoped(Browser.run(SetupView, element, { actions: [Pad] }))
  const shows = (text: RegExp) => Effect.promise(() => vi.waitFor(() => expect(element.textContent).toMatch(text), 5000))
  yield* shows(/South|Pad/)
  const before = element.textContent
  pads.mockReturnValue([two(true, false)])
  yield* shows(/listening/)
  yield* Effect.sleep("100 millis")
  expect(element.textContent).toBe("listening")
  pads.mockReturnValue([two(false, true)])
  yield* Effect.promise(() => vi.waitFor(() => expect(element.textContent).not.toBe("listening"), 5000))
  expect(element.textContent).not.toBe(before)
}))

it.live("the first press of a pad the browser had not listed yet answers a rebind", () => Effect.gen(function*() {
  const element = yield* mount
  const Menu = Input.actions("Menu", { Ask: Input.button([Input.key("KeyR")]) })
  const Setup = Scene.local({ name: "Setup", input: Menu })
  const SetupLogic = Setup.logic({
    uses: [Input.Bindings],
    on: { Ask: $ => $.send(Input.Bindings, new Input.Listen({ seat: 0, action: Pad.Jump.id })) }
  })
  const SetupView = Browser.scene(SetupLogic).make({
    view: h => h.p(h.get(Input.Bindings).listening ? "listening" : "idle")
  })
  // Browsers hide a pad until it is used, and Firefox answers with an empty list until then.
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([])
  yield* Effect.forkScoped(Browser.run(SetupView, element, { actions: [Pad, Menu] }))
  const shows = (text: string) => Effect.promise(() => vi.waitFor(() => expect(element.textContent).toBe(text), 5000))
  yield* shows("idle")
  yield* Effect.promise(() => userEvent.keyboard("r"))
  yield* shows("listening")
  pads.mockReturnValue([pad(0, true)])
  yield* shows("idle")
}))

/** Press a key on whatever has the focus. Answers whether the browser may still act on it. */
const unclaimed = (code: string) => (document.activeElement ?? document.body)
  .dispatchEvent(new KeyboardEvent("keydown", { code, key: code === "Space" ? " " : code, cancelable: true, bubbles: true }))

const Deck = Input.actions("Deck", {
  Jump: Input.button([Input.key("Space")]), Confirm: Input.button([Input.key("Enter")]),
  Climb: Input.axis([Input.keys("ArrowDown", "ArrowUp")])
})
class Pressed extends Message.make("Pressed") {}
class Ask extends Message.make("Ask") {}
const Panel = Scene.local({
  name: "Panel", input: Deck, accepts: [Pressed, Ask],
  model: Schema.Struct({ presses: Schema.Int, jumps: Schema.Int, confirms: Schema.Int })
})
const PanelLogic = Panel.logic({
  uses: [Input.Bindings],
  init: () => ({ presses: 0, jumps: 0, confirms: 0 }),
  on: {
    Pressed: $ => $.evolve({ presses: n => n + 1 }),
    Ask: $ => $.send(Input.Bindings, new Input.Listen({ seat: 0, action: Deck.Jump.id })),
    Jump: $ => $.evolve({ jumps: n => n + 1 }), Confirm: $ => $.evolve({ confirms: n => n + 1 })
  }
})
const PanelView = Browser.scene(PanelLogic).make({
  view: (h, { presses, jumps, confirms }) => {
    const { label, listening } = h.get(Input.Bindings)
    return h.div(
      h.button.attr("id", "press").on("click", new Pressed()).children("Press"),
      h.button.attr("id", "ask").on("click", new Ask()).children("Change jump"),
      h.output(`${presses} presses, ${jumps} jumps, ${confirms} confirms, ${listening ? "listening" : label(0, Deck.Jump)}`)
    )
  }
})
const panel = (options: Pick<Browser.Options, "swallow"> = {}) => Effect.gen(function*() {
  const element = yield* mount
  yield* Effect.forkScoped(Browser.run(PanelView, element, { actions: [Deck], ...options }))
  const shows = (text: string) =>
    Effect.promise(() => vi.waitFor(() => expect(element.querySelector("output")?.textContent).toBe(text), 5000))
  yield* shows("0 presses, 0 jumps, 0 confirms, Space")
  const type = (keys: string) => Effect.promise(() => userEvent.keyboard(keys))
  const click = (id: string) => Effect.promise(() => userEvent.click(element.querySelector(id)!))
  return { shows, type, click, focused: () => document.activeElement?.id }
})

it.live("the host takes the keys a seat is driven with and leaves the rest to the browser", () => Effect.gen(function*() {
  const { focused, type } = yield* panel()
  expect(["Space", "Enter", "ArrowUp", "ArrowDown"].map(unclaimed)).toEqual([false, false, false, false])
  expect(["Tab", "Backspace", "ArrowLeft", "ArrowRight", "PageDown"].map(unclaimed)).toEqual([true, true, true, true, true])
  yield* type("{Tab}")
  expect(focused()).toBe("press")
  yield* type("{Tab}")
  expect(focused()).toBe("ask")
}))

it.live("a button reached with the keyboard keeps the keys that press it", () => Effect.gen(function*() {
  const { focused, shows, type } = yield* panel()
  yield* type("{Tab}")
  expect(focused()).toBe("press")
  yield* type(" ")
  yield* shows("1 presses, 0 jumps, 0 confirms, Space")
  yield* type("{Enter}")
  yield* shows("2 presses, 0 jumps, 0 confirms, Space")
  // The button has no use for the other keys, so they still drive the game.
  expect(unclaimed("ArrowUp")).toBe(false)
}))

it.live("a button that was clicked leaves the next key to the game", () => Effect.gen(function*() {
  const { click, focused, shows, type } = yield* panel()
  yield* click("#press")
  yield* shows("1 presses, 0 jumps, 0 confirms, Space")
  expect(focused()).toBe("press")
  yield* type(" ")
  yield* shows("1 presses, 1 jumps, 0 confirms, Space")
  yield* type("{Enter}")
  yield* shows("1 presses, 1 jumps, 1 confirms, Space")
  // Walking back to the same button makes it the keyboard's again.
  yield* type("{Tab}{Shift>}{Tab}{/Shift}")
  expect(focused()).toBe("press")
  yield* type(" ")
  yield* shows("2 presses, 1 jumps, 1 confirms, Space")
}))

it.live("a seat waiting for a binding takes any key, and the host then keeps the new one", () => Effect.gen(function*() {
  const { shows, type } = yield* panel()
  yield* type("{Tab}{Tab} ")
  yield* shows("0 presses, 0 jumps, 0 confirms, listening")
  // The button that asked still has the focus, and Space is the answer instead of a second question.
  yield* type(" ")
  yield* shows("0 presses, 0 jumps, 0 confirms, Space")
  yield* type("{Enter}")
  yield* shows("0 presses, 0 jumps, 0 confirms, listening")
  expect(unclaimed("PageDown")).toBe(false)
  yield* shows("0 presses, 0 jumps, 0 confirms, PageDown")
  document.dispatchEvent(new KeyboardEvent("keyup", { code: "PageDown" }))
  ;(document.activeElement as HTMLElement).blur()
  expect([unclaimed("PageDown"), unclaimed("Space")]).toEqual([false, true])
}))

it.live("a list of keys to swallow replaces the ones the host works out", () => Effect.gen(function*() {
  yield* panel({ swallow: ["Tab"] })
  expect([unclaimed("Tab"), unclaimed("Space"), unclaimed("ArrowUp")]).toEqual([false, true, true])
}))

it.live("unmounting gives the page back its keys, its frames and its elements", () => Effect.gen(function*() {
  const element = yield* mount
  const requested = vi.spyOn(window, "requestAnimationFrame")
  const scope = yield* Scope.make()
  yield* Effect.forkIn(Scope.provide(Browser.run(ProbeView, element, { actions: [Pad] }), scope), scope)
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("canvas")).not.toBeNull()))
  yield* Effect.promise(() => userEvent.keyboard("{d>}"))
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector<HTMLElement>("[data-steer]")!.dataset["steer"]).toBe("1")))
  yield* Effect.promise(() => userEvent.keyboard("{/d}"))
  // The host takes the keys it is driven with while it runs, so the browser does nothing else with them.
  expect(unclaimed("KeyA")).toBe(false)
  yield* Scope.close(scope, yield* Effect.exit(Effect.void))
  expect(unclaimed("KeyA")).toBe(true)
  expect(element.childElementCount).toBe(0)
  yield* Effect.sleep("50 millis")
  requested.mockClear()
  yield* Effect.sleep("80 millis")
  expect(requested).not.toHaveBeenCalled()
}))

const Arena = Scene.simulation({ name: "Arena" })
const ArenaLogic = Arena.logic({})

it.live("a renderer the machine does not have fails the run and leaves nothing mounted", () => Effect.gen(function*() {
  const element = yield* mount
  const cause = new Error("device unavailable")
  const Broken = Renderer.define<null, never, Error>({ draw: null, open: () => Effect.fail(cause) })
    .scene(ArenaLogic).make({ size: [100, 50], view: () => [] })
  const error = yield* Effect.flip(Effect.scoped(Browser.run(Browser.game(Broken), element)))
  expect(error).toBeInstanceOf(Renderer.Unavailable)
  expect(error).toMatchObject({ backend: "Arena", cause })
  expect(element.childElementCount).toBe(0)
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  const Plain = Canvas.scene(ArenaLogic).make({ size: [100, 50], view: () => [] })
  const none = yield* Effect.flip(Effect.scoped(Browser.run(Browser.game(Plain), element)))
  expect(none).toMatchObject({ _tag: "RendererUnavailable", backend: "Canvas" })
  // A setting no device can have is refused before the adapter touches the canvas.
  const Flat = Three.configure({ pixelRatio: 0 }).scene(ArenaLogic).make({ size: [4, 4], view: () => [] })
  const invalid = yield* Effect.flip(Effect.scoped(Browser.run(Browser.game(Flat), element)))
  expect(invalid).toMatchObject({ _tag: "RendererUnavailable", backend: "Three.js" })
}))

it.live("a view that throws ends the run and releases the page", () => Effect.gen(function*() {
  const element = yield* mount
  const Bad = Canvas.scene(ArenaLogic).make({
    size: [100, 50], view: h => h.paint("bad", () => { throw new Error("no such sprite") })
  })
  const exit = yield* Effect.exit(Effect.scoped(Browser.run(Browser.game(Bad), element)))
  expect(String(exit)).toMatch(/PaintFailed|failed while drawing/)
  expect(element.childElementCount).toBe(0)
}))

it.live("two placements of one scene hear only their own player", () => Effect.gen(function*() {
  const element = yield* mount
  const Lane = Input.actions("Lanes", {
    Steer: Input.axis([Input.keys("KeyA", "KeyD")], { seats: [[Input.keys("KeyA", "KeyD")], [Input.keys("KeyJ", "KeyL")]] })
  })
  const Driver = Scene.simulation({
    name: "Driver", key: Player.Id, model: Schema.Struct({ x: Schema.Finite }), input: Lane
  })
  const DriverLogic = Driver.logic({ init: () => ({ x: 0 }), step: $ => $.evolve({ x: x => x + $.input.Steer }) })
  const Race = Scene.simulation({ name: "Race" })
  const RaceLogic = Race.logic({
    children: ({ players }) => ({ drivers: players.map(key => Scene.child(DriverLogic, { key })) })
  })
  const DriverView = Browser.scene(DriverLogic).make({ view: (h, model) => h.p.attrs({ class: "driver" }).children(String(model.x)) })
  const RaceView = Browser.scene(RaceLogic).make({ view: h => h.div(...h.children.drivers.each(DriverView)) })
  yield* Effect.forkScoped(Browser.run(Browser.game(RaceView, { seats: 2 }), element, { actions: [Lane], seats: 2 }))
  const at = () => Array.from(element.querySelectorAll(".driver"), node => Number(node.textContent))
  yield* Effect.promise(() => vi.waitFor(() => expect(at()).toEqual([0, 0])))
  yield* Effect.promise(() => userEvent.keyboard("{l>}"))
  yield* Effect.promise(() => vi.waitFor(() => expect(at()[1]).toBeGreaterThan(1)))
  yield* Effect.promise(() => userEvent.keyboard("{/l}"))
  expect(at()[0]).toBe(0)
}))
