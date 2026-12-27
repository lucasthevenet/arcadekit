/** Controls on a real page: presses of a mouse and a finger, the keys of the browser, and the elements for a screen reader. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp } from "vitest/browser"
import { Input, Node, Node2D, Player, Seat } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { button, keyboard, list, mouse, opened, Pad, touch } from "../controls.ts"

/** At the upper left, 60 by 30 units, which is 120 by 60 pixels. */
const corner = { align: { x: "start", y: "start" }, minWidth: 60, maxWidth: 60, minHeight: 30, maxHeight: 30, padding: 0 } as const

it.live("a press on a button belongs to it until it is let go, and the game only sees the mouse move", () => Effect.gen(function*() {
  let state: Effect.Effect<UI.Now> | undefined
  const { log, frame, aim } = yield* opened(log => Effect.map(button(log, "Pause", corner), made => { state = made.now as Effect.Effect<UI.Now> }))
  const now = () => Effect.runSync(state!)
  yield* mouse("mouseMoved", 60, 30)
  yield* frame
  expect(now()).toMatchObject({ hovered: true, held: false })
  yield* mouse("mousePressed", 60, 30, 1)
  yield* frame
  expect(now()).toMatchObject({ hovered: true, held: true })
  expect(aim()).toBeCloseTo(-0.7)
  yield* mouse("mouseReleased", 60, 30)
  yield* frame
  expect(log.splice(0)).toEqual(["Pause"])
  // Let go somewhere else, it was not meant.
  yield* mouse("mousePressed", 60, 30, 1)
  yield* mouse("mouseMoved", 300, 100, 1)
  yield* frame
  expect(now()).toMatchObject({ hovered: false, held: false })
  expect(aim()).toBeCloseTo(0.5)
  yield* mouse("mouseReleased", 300, 100)
  yield* frame
  expect(log).toEqual([])
  // A press on the game stays with the game, also over the button.
  yield* mouse("mousePressed", 300, 100, 1)
  yield* mouse("mouseMoved", 60, 30, 1)
  yield* frame
  expect(now()).toMatchObject({ hovered: false, held: false })
  yield* mouse("mouseReleased", 60, 30)
  yield* frame
  expect(log).toEqual(["fire"])
}))

it.live("a click finds a button where the offset of a camera shows it, past the edge of the world", () => Effect.gen(function*() {
  const { log, frame, named, element } = yield* opened(log => list(
    Node.box("World", Draw2D.Rect.add("Ground", { x: 0, y: 0, width: 300, height: 200, fill: "blue" }), Effect.void),
    // It shows 100 by 50 units. The bounds hold it at 50, 25, and the offset moves the picture to 40, 25.
    Node.box("Eye", Node2D.place({ x: 20, y: 20 }), Draw2D.Camera.add("Camera", {
      zoom: 2, offset: { x: -10, y: 0 }, bounds: { min: { x: 0, y: 0 }, max: { x: 300, y: 200 } }, smoothing: 5
    })),
    Node.box("Door", Node2D.place({ x: 40, y: 10 }), button(log, "Open", { ...corner, maxWidth: 40, minWidth: 40, maxHeight: 20, minHeight: 20 }))
  ))
  const { x, y, width, height } = named("Open").getBoundingClientRect()
  expect([x, y, width, height].map(Math.round)).toEqual([200, 40, 160, 80])
  // The canvas shows the button there, the ground right beside it, and nothing past the edge of the world.
  const canvas = element.querySelector("canvas")!, ctx = canvas.getContext("2d")!, scale = canvas.width / 400
  const color = (x: number, y: number) => [...ctx.getImageData(x * scale, y * scale, 1, 1).data]
  yield* frame
  expect(color(36, 80)).toEqual([0, 0, 0, 0])
  expect(color(44, 80)).toEqual([0, 0, 255, 255])
  expect(color(196, 80)).toEqual([0, 0, 255, 255])
  expect(color(204, 80)).not.toEqual([0, 0, 255, 255])
  for (const [x, says] of [[204, "Open"], [356, "Open"], [196, "fire"], [364, "fire"]] as const) {
    yield* mouse("mousePressed", x, 80, 1)
    yield* frame
    yield* mouse("mouseReleased", x, 80)
    yield* frame
    expect(log.splice(0), `at ${x}`).toEqual([says])
  }
}))

it.live("a finger on a button does not fire, and one beside it does", () => Effect.gen(function*() {
  const { log, frame } = yield* opened(log => button(log, "Pause", corner))
  yield* touch("touchStart", { x: 60, y: 30, id: 1 })
  yield* frame
  yield* touch("touchEnd")
  yield* frame
  expect(log.splice(0)).toEqual(["Pause"])
  yield* touch("touchStart", { x: 300, y: 100, id: 1 })
  yield* frame
  yield* touch("touchEnd")
  yield* frame
  expect(log).toEqual(["fire"])
}))

it.live("has an element for each control where it is, with what it is called and what it says", () => Effect.gen(function*() {
  const { find, named, frame, box, element } = yield* opened(log => Effect.gen(function*() {
    const health = yield* Node.state(100)
    yield* UI.Column.add("Status", { ...corner, minWidth: 100, maxWidth: 100, maxHeight: 100, gap: 0, label: "Status" }, Effect.gen(function*() {
      yield* UI.Label.add("Title", { text: "Ship", heading: 2 })
      yield* UI.Label.add("Said", { text: Effect.map(health.get, now => `${now} left`), live: true })
      yield* UI.ProgressBar.add("Hull", { label: "Hull", value: health.get, max: 100 })
      const hit = yield* button(log, "Hit")
      yield* button(log, "Off", { disabled: Effect.map(health.get, now => now < 100) })
      yield* Node.connect(hit.pressed, () => health.set(60))
    }))
  }))
  const status = named("Status")
  expect(status.getAttribute("role")).toBe("group")
  expect([...status.children].map(({ tagName, textContent }) => `${tagName} ${textContent}`)).toEqual(
    ["H2 Ship", "SPAN 100 left", "SPAN ", "BUTTON ", "BUTTON "])
  expect(find("[aria-live]").textContent).toBe("100 left")
  expect(named("Hull").getAttribute("aria-valuenow")).toBe("100")
  const bounds = named("Hit").getBoundingClientRect()
  expect(bounds.x).toBeCloseTo(0, 0)
  expect(bounds.width).toBeCloseTo(200, 0)
  expect(document.elementFromPoint(bounds.x + 20, bounds.y + 5)?.tagName).toBe("CANVAS")
  // A screen reader clicks without a pointer.
  named("Hit").click()
  yield* frame
  yield* frame
  expect(find("[aria-live]").textContent).toBe("60 left")
  expect(named("Hull").getAttribute("aria-valuenow")).toBe("60")
  expect((named("Off") as HTMLButtonElement).disabled).toBe(true)
  expect(box().getAttribute("aria-label")).toBe("Ship")
  expect(element.querySelectorAll("canvas")).toHaveLength(1)
}))

it.live("goes through its buttons with Tab, and uses them with the keys that the player bound", () => Effect.gen(function*() {
  const { log, frame, named } = yield* opened(log => UI.Column.add("All", { align: { x: "start", y: "start" }, gap: 4 }, list(button(log, "One"), button(log, "Two"))))
  yield* keyboard("[Tab]")
  yield* keyboard("[Tab]")
  yield* frame
  expect(document.activeElement).toBe(named("One"))
  yield* keyboard("[Space]")
  yield* frame
  yield* keyboard("[Enter]")
  yield* frame
  // One press each, and none of them fires.
  expect(log.splice(0)).toEqual(["One", "One"])
  yield* keyboard("[Tab]")
  yield* keyboard("[Enter]")
  yield* frame
  expect(log.splice(0)).toEqual(["Two"])
  // The game has the keys again once the browser is somewhere else.
  ;(document.activeElement as HTMLElement).blur()
  yield* keyboard("[Space]")
  yield* frame
  expect(log).toEqual(["fire"])
}))

it.live("a button without the keys of the page is used by those of the browser, and a rebound one is not", () => Effect.gen(function*() {
  const plain = yield* Effect.scoped(Effect.gen(function*() {
    const { log, frame, named } = yield* opened(log => button(log, "One", corner), [Pad])
    named("One").focus()
    yield* keyboard("[Space]")
    yield* frame
    yield* keyboard("[Enter]")
    yield* frame
    return log
  }))
  expect(plain).toEqual(["One", "One"])
  const Other = { ...UI.Keys, Accept: { ...UI.Keys.Accept, control: Input.button([Input.key("KeyE")]) } }
  const { log, frame, named } = yield* opened(log => button(log, "One", corner), [Other as never])
  named("One").focus()
  yield* keyboard("[Enter]")
  yield* keyboard("[Space]")
  yield* frame
  expect(log).toEqual([])
  yield* keyboard("e")
  yield* frame
  expect(log).toEqual(["One"])
}))

it.live("a slider is moved by a drag, by keys and by a screen reader", () => Effect.gen(function*() {
  const { log, frame, named } = yield* opened(log => Effect.gen(function*() {
    const state = yield* Node.state(0)
    yield* UI.Slider.add("Volume", {
      label: "Volume", max: 82, step: 1, align: { x: "start", y: "start" }, maxWidth: 100,
      value: { get: state.get, set: to => Effect.andThen(Effect.sync(() => void log.push(String(to))), state.set(to)) }
    })
  }))
  const input = named("Volume") as HTMLInputElement
  expect([input.type, input.min, input.max, input.step, input.value]).toEqual(["range", "0", "82", "1", "0"])
  yield* mouse("mousePressed", 100, 20, 1)
  yield* mouse("mouseMoved", 140, 150, 1)
  yield* frame
  yield* mouse("mouseReleased", 140, 150)
  yield* frame
  expect(log.splice(0)).toEqual(["41", "61"])
  expect(input.value).toBe("61")
  input.focus()
  yield* keyboard("[ArrowRight]")
  yield* frame
  yield* frame
  expect(log.splice(0)).toEqual(["62"])
  expect(input.value).toBe("62")
  input.value = "10"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  yield* frame
  expect(log).toEqual(["10"])
}))

it.live("a menu is a dialog, holds the focus of the browser, and leaves it to what was there before", () => Effect.gen(function*() {
  const { frame, find, named, log, box } = yield* opened(log => Effect.gen(function*() {
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.fnUntraced(function*() {
        yield* Seat.anyone.capture("all")
        yield* UI.column({ align: { x: "center", y: "center" }, skin: "panel", label: "Paused", gap: 2, padding: 2 })
        const on = yield* UI.Button.add("On", { label: "Go on", padding: 0 })
        yield* UI.Button.add("Leave", { label: "Leave", padding: 0 })
        yield* Node.connect(on.pressed, () => Node.free)
      })
    }) {}
    const menus = yield* Node.group("Menus", Menu)
    const pause = yield* button(log, "Pause", corner)
    yield* Node.connect(pause.pressed, () => menus.spawn())
  }))
  yield* keyboard("[Tab]")
  yield* keyboard("[Tab]")
  expect(document.activeElement).toBe(named("Pause"))
  yield* keyboard("[Enter]")
  yield* frame
  yield* frame
  const dialog = find("[role=dialog]")
  expect(dialog.getAttribute("aria-label")).toBe("Paused")
  expect(dialog.getAttribute("aria-modal")).toBe("true")
  expect(named("Pause").inert).toBe(true)
  expect(dialog.closest("[inert]")).toBe(null)
  expect(document.activeElement).toBe(named("Go on"))
  yield* keyboard("[ArrowDown]")
  yield* frame
  expect(document.activeElement).toBe(named("Leave"))
  // A click beside the menu gives the surface the focus of the browser, and the menu takes it back.
  yield* mouse("mousePressed", 390, 190, 1)
  yield* mouse("mouseReleased", 390, 190)
  yield* frame
  expect(document.activeElement).toBe(named("Leave"))
  yield* keyboard("[ArrowUp]")
  yield* keyboard("[Enter]")
  yield* frame
  yield* frame
  expect(find("[role=dialog]")).toBe(null)
  expect(named("Pause").inert).toBe(false)
  expect(document.activeElement).toBe(named("Pause"))
  expect(log).toEqual(["Pause"])
  expect(box().tabIndex).toBe(-1)
}))

it.live("takes the focus of the browser from nothing else on the page", () => Effect.gen(function*() {
  const field = yield* Effect.acquireRelease(Effect.sync(() => document.body.appendChild(document.createElement("input"))),
    field => Effect.sync(() => field.remove()))
  const { frame, named } = yield* opened(log => Effect.andThen(Player.anyone.capture([UI.Keys]), list(button(log, "One", corner))))
  yield* frame
  // Nobody did anything here yet, so a page that holds a game can be read from its start.
  expect(document.activeElement).toBe(document.body)
  field.focus()
  yield* keyboard("[ArrowDown]")
  yield* frame
  expect(document.activeElement).toBe(field)
  field.blur()
  yield* keyboard("[ArrowDown]")
  yield* frame
  expect(document.activeElement).toBe(named("One"))
  field.focus()
  yield* frame
  expect(document.activeElement).toBe(field)
}))

it.live("lets go of what is held when the window loses the focus", () => Effect.gen(function*() {
  const { frame, log } = yield* opened(log => button(log, "One", corner))
  yield* mouse("mousePressed", 60, 30, 1)
  window.dispatchEvent(new Event("blur"))
  yield* mouse("mouseReleased", 60, 30)
  yield* frame
  expect(log).toEqual([])
}))

/** Ten buttons of 30 units, which are 60 pixels, in the left half of the surface. */
const list10 = (log: string[]) => UI.Scroll.add("List", { label: "List", padding: 0, minWidth: 100, align: { x: "start" } },
  UI.Column.add("Rows", { gap: 0 }, list(...Array.from({ length: 10 }, (_, i) => button(log, `Row ${i}`, { minHeight: 30, maxHeight: 30, padding: 0 })))))

it.live("a wheel over a list scrolls it, and not the page or the game", () => Effect.gen(function*() {
  const { frame, named, zoom } = yield* opened(log => list10(log))
  const wheel = (x: number, y: number, deltaY: number) => Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel", x, y, deltaX: 0, deltaY
  } as never))
  const prevented: boolean[] = [], seen = (event: Event) => void prevented.push(event.defaultPrevented)
  window.addEventListener("wheel", seen)
  yield* Effect.addFinalizer(() => Effect.sync(() => window.removeEventListener("wheel", seen)))
  yield* wheel(100, 100, 90)
  yield* Effect.promise(() => vi.waitFor(() => expect(prevented).toEqual([true])))
  yield* frame
  yield* frame
  expect(named("Row 1").getBoundingClientRect().y).toBeCloseTo(-30, 0)
  expect(zoom()).toBe(0)
  yield* wheel(300, 100, 90)
  yield* Effect.promise(() => vi.waitFor(() => expect(prevented).toEqual([true, false])))
  yield* frame
  expect(zoom()).toBeCloseTo(0.9)
}))

it.live("a finger scrolls a list and does not press what it began on, and the list comes to rest", () => Effect.gen(function*() {
  const { frame, named, log } = yield* opened(log => list10(log)), y = () => named("Row 0").getBoundingClientRect().y
  yield* touch("touchStart", { x: 100, y: 150, id: 1 })
  yield* frame
  yield* touch("touchMove", { x: 100, y: 140, id: 1 })
  yield* frame
  expect(y()).toBeCloseTo(0, 0)
  yield* touch("touchMove", { x: 100, y: 110, id: 1 })
  yield* frame
  yield* frame
  expect(y()).toBeCloseTo(-30, 0)
  yield* touch("touchMove", { x: 100, y: 90, id: 1 })
  yield* frame
  yield* touch("touchEnd")
  const places: number[] = []
  for (let i = 0; i < 120; i++) {
    yield* frame
    places.push(y())
  }
  expect(places[10]).toBeLessThan(places[0]! - 1)
  expect(places[119]).toBe(places[118])
  // It came to rest by itself, and not at the end, which is 400 pixels away.
  expect(places[119]).toBeGreaterThan(-390)
  expect(log).toEqual([])
  // One that does not move presses.
  yield* touch("touchStart", { x: 100, y: 100, id: 1 })
  yield* touch("touchEnd")
  yield* frame
  expect(log).toHaveLength(1)
}))

it.live("Tab brings a control into sight, and what is cut off is cut off for a screen reader too", () => Effect.gen(function*() {
  const { frame, named } = yield* opened(log => UI.Column.add("Side", { gap: 0, margin: { top: 10, bottom: 10, left: 0, right: 0 } }, list10(log)))
  expect(getComputedStyle(named("List")).clipPath).toBe("inset(10% 50% 10% 0%)")
  expect(named("List").tabIndex).toBe(-1)
  for (let i = 0; i < 6; i++) yield* keyboard("[Tab]")
  yield* frame
  yield* frame
  expect(document.activeElement).toBe(named("Row 4"))
  const { y, bottom } = named("Row 4").getBoundingClientRect()
  expect(y).toBeGreaterThanOrEqual(20)
  expect(bottom).toBeLessThanOrEqual(180)
}))
