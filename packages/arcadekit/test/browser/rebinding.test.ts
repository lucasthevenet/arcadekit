/** A settings screen beside a picture, whose player answers with a real keyboard, mouse and gamepad. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, type Layer } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

const Pad = Input.actions("Pad", {
  Run: Input.axis(), Jump: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
  Jump: [Input.key("Space"), Input.pad("South")]
})
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const jumps = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Pad.Jump), () => jumps.update(n => n + 1))
    return { jumps: jumps.get, keys: yield* Seat.of(Seat.first).bindings }
  })
}) {}
const Field = Browser.surface(Page, { size: [400, 200] })
/** Everything over the picture is 40 pixels high. */
const row = "position:absolute;box-sizing:border-box;top:0;height:40px;width:60px;margin:0;"
const view = (picture: boolean) => Browser.node(Page, Effect.fnUntraced(function*(h, { keys }) {
  const slots = (yield* Effect.forEach(keys.actions, keys.slots)).flat()
  return h.div(
    ...(picture ? [h.viewport(Field)] : []),
    ...slots.map((slot, i) => h.button.key(String(i)).attr("style", `${row}left:${i * 60}px`).on("click", keys.listen(slot))
      .children(slot.listening ? "..." : slot.label)),
    h.button.attrs({ style: `${row}left:300px` }).on("click", keys.cancel).children("Cancel")
  )
}))

const gamepad = (buttons: readonly number[], axes: readonly number[] = [0, 0]): Gamepad => ({
  axes, buttons: [0, 1, 2, 3].map(at => ({ pressed: buttons.includes(at), touched: false, value: Number(buttons.includes(at)) })),
  connected: true, id: "pad", index: 0, mapping: "standard", timestamp: 0, vibrationActuator: null as never, hapticActuators: []
})
afterEach(() => { vi.restoreAllMocks() })

const controls = Input.layer(PadKeys)
const opened = Effect.fnUntraced(function*(picture = true, input: Layer.Layer<Layer.Success<typeof controls>> = controls) {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const element = document.createElement("div")
    element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px"
    document.body.append(element)
    return element
  }), element => Effect.sync(() => element.remove()))
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([null])
  const handle = yield* Browser.attach(view(picture), element).pipe(Effect.provide([Canvas.layer, input]))
  if (picture) yield* Effect.promise(() => vi.waitFor(() =>
    expect(element.querySelector<HTMLElement>("[data-arcadekit-surface]")?.style.touchAction).toBe("none")))
  const tick = Effect.orDie(handle.tick), names = ["left", "middle", "right", "back", "forward"]
  /** What the browser would do by itself after these events. */
  const kept: string[] = []
  for (const name of ["mousedown", "mouseup", "auxclick", "contextmenu"]) {
    const hear = (event: Event) => { if ((event as MouseEvent).button > 0 && !event.defaultPrevented) kept.push(name) }
    window.addEventListener(name, hear)
    yield* Effect.addFinalizer(() => Effect.sync(() => window.removeEventListener(name, hear)))
  }
  const click = (x: number, y: number, button = 0) => Effect.gen(function*() {
    for (const type of ["mousePressed", "mouseReleased"]) {
      yield* Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
        type, x, y, button: names[button], buttons: type === "mousePressed" ? [1, 4, 2, 8, 16][button] : 0, clickCount: 1
      } as never))
      yield* tick
    }
    yield* tick
  })
  return {
    tick, click, kept, jumps: () => handle.read(page => page.jumps),
    labels: () => handle.read(({ keys }) => Effect.map(Effect.forEach(keys.actions, keys.slots), all =>
      all.flat().map(({ label, listening }) => listening ? "..." : label))),
    listen: (slot: number) => click(slot * 60 + 30, 20), cancel: click(330, 20),
    type: (keys: string) => Effect.andThen(Effect.promise(() => userEvent.keyboard(keys)), Effect.andThen(tick, tick)),
    use: (pad: Gamepad | null, slot = 0) => Effect.andThen(
      Effect.sync(() => pads.mockReturnValue([...Array.from({ length: slot }, () => null), pad])),
      // The host looks at the gamepads once for each frame of the browser.
      Effect.andThen(Effect.promise(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))), Effect.andThen(tick, tick)))
  }
})

it.live("a key takes the slot that listens, and nothing else of the action", () => Effect.gen(function*() {
  const page = yield* opened()
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Space", "Pad 0"])
  yield* page.listen(3)
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "...", "Pad 0"])
  yield* page.type("k")
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "K", "Pad 0"])
  yield* page.listen(1)
  yield* page.type("k")
  expect(page.labels()).toEqual(["A", "K", "Axis 0", "D", "Pad 0"])
  expect(page.jumps()).toBe(0)
  yield* page.type("d")
  expect(page.jumps()).toBe(1)
}))

it.live("the main button of the mouse is an answer on the picture, and cancels on Cancel", () => Effect.gen(function*() {
  const page = yield* opened()
  yield* page.listen(3)
  yield* page.cancel
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Space", "Pad 0"])
  yield* page.listen(3)
  yield* page.click(200, 150)
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Click 0", "Pad 0"])
  expect(page.jumps()).toBe(0)
  yield* page.click(200, 150)
  expect(page.jumps()).toBe(1)
}))

it.live.each([["the picture", 150], ["HTML", 20]] as const)("another button of the mouse is an answer on %s, and the browser leaves it alone", ([, y]) =>
  Effect.gen(function*() {
    const page = yield* opened()
    yield* page.click(200, y, 2)
    expect(page.kept).toContain("contextmenu")
    page.kept.length = 0
    yield* page.listen(3)
    yield* page.click(200, y, 2)
    expect(page.labels()).toEqual(["A", "D", "Axis 0", "Click 2", "Pad 0"])
    expect([page.kept, page.jumps()]).toEqual([[], 0])
    // From now on it jumps on the picture, and is the browser's on HTML.
    yield* page.click(200, 150, 2)
    expect([page.kept, page.jumps()]).toEqual([[], 1])
    yield* page.click(200, 20, 2)
    expect(page.kept).toContain("contextmenu")
    expect(page.jumps()).toBe(1)
  }))

it.live("a page that draws no picture takes no button of a mouse, because nothing would hear it", () => Effect.gen(function*() {
  const page = yield* opened(false)
  yield* page.listen(3)
  yield* page.click(200, 20, 2)
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "...", "Pad 0"])
  expect(page.kept).toContain("contextmenu")
}))

it.live("a gamepad answers for its own slots, whichever one it is", () => Effect.gen(function*() {
  const page = yield* opened()
  yield* page.use(gamepad([]), 1)
  yield* page.listen(4)
  yield* page.use(gamepad([], [0, 0.9]), 1) // A stick is no button.
  yield* page.use(gamepad([3]), 1)
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Space", "Pad 3"])
  yield* page.use(gamepad([]), 1)
  yield* page.listen(2)
  yield* page.use(gamepad([], [0.2, 0.4]), 1) // It is not pushed far enough.
  expect(page.labels()[2]).toBe("...")
  yield* page.use(gamepad([], [0.2, -0.8]), 1)
  expect(page.labels()).toEqual(["A", "D", "Axis 1", "Space", "Pad 3"])
  expect(page.jumps()).toBe(0)
}))

it.live("an axis that never rested is no answer, and the gamepad of another seat is none either", () => Effect.gen(function*() {
  const page = yield* opened(true, Input.layerSeats([{ controls: [PadKeys], pad: 0 }, { controls: [PadKeys], pad: 1 }]))
  yield* page.listen(2)
  yield* page.use(gamepad([], [0, -1])) // Some triggers say -1 when nobody touches them.
  yield* page.use(gamepad([], [0, -1]))
  expect(page.labels()[2]).toBe("...")
  yield* page.use(gamepad([]), 1)
  yield* page.use(gamepad([3], [0.9, 0]), 1)
  expect(page.labels()[2]).toBe("...")
  yield* page.use(gamepad([]))
  yield* page.use(gamepad([], [0, 0.9]))
  expect(page.labels()[2]).toBe("Axis 1")
}))

it.live("nobody is stuck without the device of a slot", () => Effect.gen(function*() {
  const page = yield* opened()
  yield* page.listen(4)
  yield* page.type("{Escape}")
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Space", "Pad 0"])
  yield* page.use(gamepad([]))
  yield* page.listen(3)
  yield* page.use(gamepad([0]))
  expect(page.labels()).toEqual(["A", "D", "Axis 0", "Space", "Pad 0"])
  expect(page.jumps()).toBe(0)
}))
