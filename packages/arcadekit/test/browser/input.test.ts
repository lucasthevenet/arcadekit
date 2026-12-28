/** Physical devices through a mounted host: pointers that leave the game, two thumbs, gamepads, and what unmounting gives back. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Logger, Scope } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Input, Node, Player, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D, Renderer } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"

const Pad = Input.actions("Devices", {
  Steer: Input.axis(),
  X: Input.axis(),
  Drag: Input.button(),
  Zoom: Input.axis(),
  Hold: Input.button(),
  Walk: Input.axis(),
  Jump: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Steer: [Input.keys("KeyA", "KeyD")],
  X: [Input.pointer("x")],
  Drag: [Input.pointerDown({ device: "mouse" })],
  Zoom: [Input.wheel("y")],
  Hold: [Input.pointerDown({ device: "touch" })],
  Walk: [Input.padAxis("LeftX")],
  Jump: [Input.pad("South")]
})

/** It writes down what it hears, so a test reads the tick it just ran and not the next picture of it. */
class Probe extends Node.Service<Probe>()("Probe", {
  make: Effect.fnUntraced(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const input = Seat.of(Seat.first).read(Pad)
    const heard = yield* Node.state<Partial<Effect.Success<typeof input>>>({})
    const jumps = yield* Node.state(0), turned = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Pad.Jump), () => jumps.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const now = yield* input
      yield* heard.set(now)
      yield* turned.update(n => n + now.Zoom)
    }))
    return { heard: heard.get, jumps: jumps.get, turned: turned.get }
  })
}) {}
const Field = Browser.surface(Probe, { size: [400, 200] })
const ProbeView = Browser.node(Probe, Effect.fnUntraced(function*(h, probe) {
  return h.div.attrs({ "data-steer": String((yield* probe.heard).Steer ?? 0) }).children(h.viewport(Field))
}))

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px"
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

/** A handle a test ticks by hand, so nothing here waits for a display. */
const opened = Effect.gen(function*() {
  const element = yield* mount
  const handle = yield* Browser.attach(ProbeView, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]))
  yield* Effect.promise(() => vi.waitFor(() => 
    expect(element.querySelector<HTMLElement>("[data-arcadekit-surface]")?.style.touchAction).toBe("none")))
  return {
    element, frame: Effect.map(handle.tick, () => handle.read(probe => probe.heard)),
    jumps: () => handle.read(probe => probe.jumps), turned: () => handle.read(probe => probe.turned)
  }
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
  const { element, frame, turned } = yield* opened
  yield* Effect.promise(async () => {
    const scrolled = new Promise<void>(resolve => element.addEventListener("wheel", () => resolve(), { once: true }))
    await cdp().send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 300, y: 50, deltaX: 0, deltaY: -75 })
    await scrolled
  })
  expect((yield* frame).Zoom).toBe(-0.75)
  expect((yield* frame).Zoom).toBe(0)
  expect(turned()).toBe(-0.75)
}))

it.live("the first of two fingers aims until it lifts, and then the other one does", () => Effect.gen(function*() {
  const { frame } = yield* opened
  const touch = (type: "touchStart" | "touchMove" | "touchCancel", ...touchPoints: { x: number; y: number; id: number }[]) =>
    send("Input.dispatchTouchEvent", { type, touchPoints })
  yield* touch("touchStart", { x: 100, y: 40, id: 1 }, { x: 350, y: 80, id: 2 })
  expect(yield* frame).toMatchObject({ X: -0.5, Hold: true })
  yield* touch("touchMove", { x: 300, y: 80, id: 1 }, { x: 400, y: 150, id: 2 })
  expect(yield* frame).toMatchObject({ X: 0.5, Hold: true })
  // Chromium answers before the page has heard that both are gone.
  const gone = new Promise<void>(resolve => {
    let down = 2
    const heard = () => {
      if (--down > 0) return
      window.removeEventListener("pointercancel", heard)
      setTimeout(resolve)
    }
    window.addEventListener("pointercancel", heard)
  })
  yield* touch("touchCancel")
  yield* Effect.promise(() => gone)
  expect(yield* frame).toMatchObject({ X: 0, Hold: false })
}))

it.live("a mouse aims from where it rests, and a finger only while it is down", () => Effect.gen(function*() {
  const { frame } = yield* opened
  yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 40 })
  expect(yield* frame).toMatchObject({ X: -0.5 })
  yield* send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 300, y: 40, id: 1 }] })
  expect(yield* frame).toMatchObject({ X: 0.5 })
  yield* send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  expect(yield* frame).toMatchObject({ X: -0.5 })
}))

const pad = (x: number, pressed: boolean): Gamepad => ({
  id: "test", index: 0, connected: true, mapping: "standard", timestamp: performance.now(), hapticActuators: [],
  axes: [x], buttons: [{ pressed, touched: pressed, value: Number(pressed) }],
  vibrationActuator: { playEffect: async () => "complete", reset: async () => "complete", pulse: async () => true }
})

it.live("a gamepad button held through a lost focus does not press again, and unplugging lets go", () => Effect.gen(function*() {
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([pad(0, false)])
  const { frame, jumps } = yield* opened
  pads.mockReturnValue([pad(-0.75, true)])
  expect(yield* frame).toMatchObject({ Walk: -0.75, Jump: true })
  expect(jumps()).toBe(1)
  window.dispatchEvent(new Event("blur"))
  yield* frame
  yield* frame
  expect(jumps()).toBe(1)
  pads.mockReturnValue([null])
  expect(yield* frame).toMatchObject({ Walk: 0, Jump: false })
}))

it.live("the button that opened a rebind is not its answer", () => Effect.gen(function*() {
  const element = yield* mount
  class Setup extends Node.Service<Setup>()("Setup", {
    make: Seat.of(Seat.first).bindings.pipe(
      Effect.tap(keys => Node.connect(Seat.anyone.pressed(Pad.Jump), () => keys.listen(Pad.Jump)))
    )
  }) {}
  const SetupView = Browser.node(Setup, Effect.fnUntraced(function*(h, { label, listening }) {
    return h.p((yield* listening) ? "listening" : yield* label(Pad.Jump))
  }))
  const two = (south: boolean, east: boolean): Gamepad => ({
    ...pad(0, south), buttons: [south, east].map(pressed => ({ pressed, touched: pressed, value: Number(pressed) }))
  })
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([two(false, false)])
  yield* Effect.forkScoped(Browser.run(SetupView, element).pipe(Effect.provide(Input.layer(PadKeys))))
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
  const Menu = Input.actions("Menu", { Ask: Input.button() })
  const MenuKeys = Input.bind(Menu, { Ask: [Input.key("KeyR")] })
  class Setup extends Node.Service<Setup>()("Setup", {
    make: Seat.of(Seat.first).bindings.pipe(
      Effect.tap(keys => Node.connect(Seat.anyone.pressed(Menu.Ask), () => keys.listen(Pad.Jump)))
    )
  }) {}
  const SetupView = Browser.node(Setup, Effect.fnUntraced(function*(h, { listening }) {
    return h.p((yield* listening) ? "listening" : "idle")
  }))
  // Browsers hide a pad until it is used, and Firefox answers with an empty list until then.
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([])
  yield* Effect.forkScoped(Browser.run(SetupView, element).pipe(Effect.provide(Input.layer(PadKeys, MenuKeys))))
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
  Jump: Input.button(), Confirm: Input.button(),
  Climb: Input.axis()
})
const DeckKeys = Input.bind(Deck, {
  Jump: [Input.key("Space")],
  Confirm: [Input.key("Enter")],
  Climb: [Input.keys("ArrowDown", "ArrowUp")]
})
class Panel extends Node.Service<Panel>()("Panel", {
  make: Effect.fnUntraced(function*() {
    const { label, listen, listening, slots } = yield* Seat.of(Seat.first).bindings
    const presses = yield* Node.state(0), jumps = yield* Node.state(0), confirms = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Deck.Jump), () => jumps.update(n => n + 1))
    yield* Node.connect(Seat.anyone.pressed(Deck.Confirm), () => confirms.update(n => n + 1))
    return {
      presses: presses.get, jumps: jumps.get, confirms: confirms.get, press: presses.update(n => n + 1),
      ask: Effect.flatMap(slots(Deck.Jump), ([slot]) => listen(slot!)), key: label(Deck.Jump), listening
    }
  })
}) {}
const PanelView = Browser.node(Panel, Effect.fnUntraced(function*(h, panel) {
  const counts = `${yield* panel.presses} presses, ${yield* panel.jumps} jumps, ${yield* panel.confirms} confirms`
  return h.div(
    h.button.attr("id", "press").on("click", panel.press).children("Press"),
    h.button.attr("id", "ask").on("click", panel.ask).children("Change jump"),
    h.output(`${counts}, ${(yield* panel.listening) ? "listening" : yield* panel.key}`)
  )
}))
const panel = (options: Pick<Browser.Options, "swallow"> = {}) => Effect.gen(function*() {
  const element = yield* mount
  yield* Effect.forkScoped(Browser.run(PanelView, element, { ...options }).pipe(Effect.provide(Input.layer(DeckKeys))))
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
  yield* Effect.forkIn(Browser.run(ProbeView, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Scope.provide(scope)), scope)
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

class Flat extends Node.Service<Flat>()("Flat", {
  make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "teal" })
}) {}
class Deep extends Node.Service<Deep>()("Deep", { make: () => Draw3D.Box.add("Box", {}) }) {}

it.live("a renderer the machine does not have fails the run, says why and leaves nothing mounted", () => Effect.gen(function*() {
  const logged: string[] = [], logger = Logger.layer([Logger.make(({ message, cause }) => { logged.push(`${String(message)} ${Cause.pretty(cause)}`) })])
  const element = yield* mount
  const size = [100, 50] as const
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  const none = yield* Browser.run(Browser.surface(Flat, { size }), element).pipe(
    Effect.provide([Canvas.layer, logger]), Effect.scoped, Effect.flip
  )
  expect(none).toBeInstanceOf(Renderer.Unavailable)
  expect(none).toMatchObject({ _tag: "RendererUnavailable", backend: "Canvas" })
  // A setting no device can have is refused before the adapter touches the canvas.
  const invalid = yield* Browser.run(Browser.surface(Deep, { size }), element).pipe(
    Effect.provide([Three.configure({ pixelRatio: 0 }).layer, logger]), Effect.scoped, Effect.flip
  )
  expect(invalid).toMatchObject({ _tag: "RendererUnavailable", backend: "Three.js" })
  expect(logged).toEqual([
    expect.stringMatching(/The game stopped[^]*Unable to initialize Canvas/), expect.stringMatching(/The game stopped[^]*Unable to initialize Three\.js[^]*pixel ?ratio/i)
  ])
  expect(element.childElementCount).toBe(0)
}))

it.live("a node that throws while it draws ends the run and releases the page", () => Effect.gen(function*() {
  const element = yield* mount
  class Bad extends Node.Service<Bad>()("Bad", {
    make: () => Canvas.paint(h => h.paint("bad", () => { throw new Error("no such sprite") }))
  }) {}
  const exit = yield* Browser.run(Browser.surface(Bad, { size: [100, 50] }), element).pipe(
    Effect.provide(Canvas.layer), Effect.scoped, Effect.exit
  )
  expect(String(exit)).toMatch(/PaintFailed|failed while drawing/)
  expect(element.childElementCount).toBe(0)
}))

it.live("two nodes of one class hear only their own player", () => Effect.gen(function*() {
  const element = yield* mount
  const Lane = Input.actions("Lanes", {
    Steer: Input.axis()
  })
  const LeftLane = Input.bind(Lane, { Steer: [Input.keys("KeyA", "KeyD")] })
  const RightLane = Input.bind(Lane, { Steer: [Input.keys("KeyJ", "KeyL")] })
  class Driver extends Node.Service<Driver>()("Driver", {
    make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
      const x = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const { Steer } = yield* Player.of(player).read(Lane)
        yield* x.update(x => x + Steer)
      }))
      return { x: x.get }
    })
  }) {}
  class Race extends Node.Service<Race>()("Race", {
    make: Effect.fnUntraced(function*() {
      const drivers = yield* Node.group("Drivers", Driver)
      yield* Node.connect(Player.joined, ({ id: player }) => drivers.spawn({ player }))
    })
  }) {}
  const DriverView = Browser.node(Driver, (h, { x }) =>
    Effect.map(x, x => h.p.attrs({ class: "driver" }).children(String(x))))
  const RaceView = Browser.node(Race, h => h.div(...h.nodes(DriverView)))
  const race = Browser.game(Node.simulation(Race, { input: [Lane] }), RaceView)
  yield* Effect.forkScoped(Browser.run(race, element).pipe(Effect.provide(Input.layerSeats([{ controls: [LeftLane] }, { controls: [RightLane] }]))))
  const at = () => Array.from(element.querySelectorAll(".driver"), node => Number(node.textContent))
  yield* Effect.promise(() => vi.waitFor(() => expect(at()).toEqual([0, 0])))
  yield* Effect.promise(() => userEvent.keyboard("{l>}"))
  yield* Effect.promise(() => vi.waitFor(() => expect(at()[1]).toBeGreaterThan(1)))
  yield* Effect.promise(() => userEvent.keyboard("{/l}"))
  expect(at()[0]).toBe(0)
}))
