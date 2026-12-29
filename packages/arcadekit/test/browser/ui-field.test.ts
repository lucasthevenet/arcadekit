/** What the browser shows on a surface itself: a field that a player writes in, and HTML of the page. */
import { describe, expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Node, Node2D, Player, Seat } from "arcadekit"
import { Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { UI } from "arcadekit/ui"
import { button, keyboard, list, mouse, opened as page, touch, without } from "../controls.ts"
import { present } from "../surfaces.ts"

const half = { align: { x: "start", y: "start" }, minWidth: 100, maxWidth: 100, minHeight: 40, maxHeight: 40 } as const
/** A field of 100 by 40 units, which is 200 by 80 pixels, that writes down what is done with it. */
const field = (log: string[], props: Partial<UI.TextFieldProps> = {}, kept = (text: string) => text) => Effect.gen(function*() {
  const name = yield* Node.state("")
  const made = yield* UI.TextField.add("Name", {
    label: "Name", value: { get: name.get, set: text => name.set(kept(text)) }, ...half, ...props
  })
  yield* Node.connect(made.submitted, () => Effect.map(name.get, name => void log.push(`sent ${name}`)))
  yield* Node.connect(Player.anyone.pressed(UI.Keys.Cancel), () => Effect.sync(() => void log.push("cancel")))
  return made
}) as Effect.Effect<unknown, never, any>
const input = (element: HTMLElement) => element as HTMLInputElement
const at = (x: number, y: number) => document.elementFromPoint(x, y)
const wheel = (x: number, y: number, deltaY: number) => Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
  type: "mouseWheel", x, y, deltaX: 0, deltaY
} as never))

it.live("a surface that fills its element keeps what is in its canvas where it is drawn", () => Effect.gen(function*() {
  const { frame, find, named, box } = yield* page(log => list(field(log, { align: { x: "end", y: "end" } }), button(log, "Go", { align: { x: "start", y: "end" } })),
    undefined, undefined, Canvas.layer, "fill")
  const right = () => [named("Name"), named("Go")].map(element => {
    const { left, bottom } = element.getBoundingClientRect()
    return [Math.round(left), Math.round(bottom)]
  })
  expect(find("canvas").contains(named("Go"))).toBe(true)
  expect(right()).toEqual([[300, 200], [0, 200]])
  box().style.width = "300px"
  box().style.height = "150px"
  yield* Effect.promise(() => vi.waitFor(async () => {
    await Effect.runPromise(Effect.scoped(frame))
    expect(right()).toEqual([[200, 150], [0, 150]])
  }))
  expect(at(250, 130)).toBe(named("Name"))
}))

const news = Effect.gen(function*() {
  const likes = yield* Node.state(0)
  yield* UI.Html.add("Article", { ...half, minHeight: 60, maxHeight: 60 }, Effect.fnUntraced(function*(h) {
    return h.article(
      h.button.attr("id", "like").on("click", likes.update(n => n + 1)).children(`${yield* likes.get} likes`),
      ...Array.from({ length: 10 }, (_, i) => h.p.key(String(i)).children(`Line ${i}`))
    )
  }))
}) as Effect.Effect<unknown, never, any>

describe.each([["in the canvas", true, Canvas.layer], ["over the canvas", false, without], ["with Pixi", true, Pixi.layer]] as const)("%s", (_, held, renderer) => {
  const opened = (make: Parameters<typeof page>[0]) => page(make, undefined, undefined, renderer)

  it.live("a player writes in a field, and the game hears nothing of it", () => Effect.gen(function*() {
    const { log, frame, named, handle } = yield* opened(log => field(log))
    const name = input(named("Name")), rect = name.getBoundingClientRect()
    expect([rect.x, rect.y, rect.width, rect.height]).toEqual([0, 0, 200, 80])
    expect(at(100, 40)).toBe(name)
    yield* mouse("mousePressed", 100, 40, 1)
    yield* mouse("mouseReleased", 100, 40)
    expect(document.activeElement).toBe(name)
    yield* keyboard("a b")
    // A display that is faster than the game does not take back what the game has not heard yet.
    present(handle)
    expect(name.value).toBe("a b")
    yield* frame
    yield* keyboard("[ArrowLeft]c")
    yield* frame
    expect(name.value).toBe("a cb")
    yield* keyboard("[Enter]")
    yield* frame
    // Space, the arrows and the press were not for the game.
    expect(log).toEqual(["sent a cb"])
    // The game gets the player back with a press on it.
    yield* mouse("mousePressed", 350, 150, 1)
    yield* mouse("mouseReleased", 350, 150)
    yield* frame
    expect(document.activeElement).not.toBe(name)
    yield* keyboard("[Space]")
    yield* frame
    expect(log.slice(1)).toEqual(["fire", "fire"])
    expect(name.value).toBe("a cb")
  }))

  it.live("the state decides what is in a field, and the caret stays where it is", () => Effect.gen(function*() {
    const { frame, named } = yield* opened(log => field(log, {}, text => text.toUpperCase().slice(0, 4)))
    const name = input(named("Name"))
    name.focus()
    yield* keyboard("abc")
    yield* frame
    expect(name.value).toBe("ABC")
    name.setSelectionRange(1, 1)
    yield* keyboard("x")
    yield* frame
    expect([name.value, name.selectionStart, name.selectionEnd]).toEqual(["AXBC", 2, 2])
    yield* keyboard("y")
    yield* frame
    expect(name.value).toBe("AXYB")
  }))

  it.live("a method that composes letters is not disturbed, and Enter there is its own", () => Effect.gen(function*() {
    const { log, frame, named } = yield* opened(log => field(log, {}, text => text.toUpperCase()))
    const name = input(named("Name"))
    name.focus()
    yield* Effect.promise(() => cdp().send("Input.imeSetComposition", { text: "ka", selectionStart: 2, selectionEnd: 2 } as never))
    yield* frame
    yield* frame
    expect(name.value).toBe("ka")
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }))
    yield* frame
    expect(log).toEqual([])
    yield* Effect.promise(() => cdp().send("Input.insertText", { text: "ka" } as never))
    yield* frame
    yield* frame
    expect(name.value).toBe("KA")
  }))

  it.live("a menu is left with its keys from a field in it", () => Effect.gen(function*() {
    const { log, frame, named } = yield* opened(log => Effect.andThen(Player.anyone.capture([UI.Keys]), UI.Column.add("Menu", { gap: 0 }, list(
      field(log), button(log, "Save", { minHeight: 30, padding: 0 })
    ))))
    yield* mouse("mousePressed", 100, 40, 1)
    yield* mouse("mouseReleased", 100, 40)
    yield* frame
    yield* keyboard("hi[ArrowLeft]o[Escape]")
    yield* frame
    expect(input(named("Name")).value).toBe("hoi")
    expect(document.activeElement).toBe(named("Name"))
    expect(log.splice(0)).toEqual(["cancel"])
    yield* keyboard("[ArrowDown]")
    yield* frame
    expect(document.activeElement).toBe(named("Save"))
    yield* keyboard("[ArrowUp]")
    yield* frame
    expect(document.activeElement).toBe(named("Name"))
    // Enter sends it once, although it is also the key that accepts.
    yield* keyboard("[Enter]")
    yield* frame
    expect(log).toEqual(["sent hoi"])
  }))

  it.live("what is drawn over a field covers it, and what holds everything back closes it", () => Effect.gen(function*() {
    let open: Effect.Effect<unknown> = Effect.void
    const { frame, named, log } = yield* opened(log => Effect.gen(function*() {
      const over = yield* Node.state(false)
      open = over.set(true) as Effect.Effect<unknown>
      yield* field(log)
      yield* button(log, "Over", { align: { x: "start", y: "start" }, minWidth: 50, maxWidth: 50, minHeight: 20, maxHeight: 20, padding: 0 })
      class Menu extends Node.Service<Menu>()("Menu", { make: () => Effect.andThen(Seat.anyone.capture("all"), UI.column({ label: "Menu", skin: "panel", align: { x: "end" } })) }) {}
      const menus = yield* Node.group("Menus", Menu)
      yield* Node.process(Effect.flatMap(over.get, now => now ? Effect.andThen(over.set(false), menus.spawn()) : Effect.void))
    }))
    const name = named("Name")
    expect(at(150, 60)).toBe(name)
    expect(at(50, 20)).not.toBe(name)
    yield* mouse("mousePressed", 50, 20, 1)
    yield* mouse("mouseReleased", 50, 20)
    yield* frame
    expect(log.splice(0)).toEqual(["Over"])
    Effect.runSync(open)
    yield* frame
    yield* frame
    expect(at(150, 60)).not.toBe(name)
    expect(name.matches("[inert]")).toBe(true)
  }))

  it.live("a field in a list is cut with it, and a finger that scrolls does not open the keyboard", () => Effect.gen(function*() {
    const { frame, named } = yield* opened(() => Effect.andThen(Player.anyone.capture([UI.Keys]), UI.Scroll.add("List", { label: "List", padding: 0, margin: { top: 20, bottom: 20 } },
      UI.Column.add("Rows", { gap: 0 }, list(...[0, 1, 2, 3].map(i => UI.TextField.add(`${i}`, {
        label: `${i}`, value: { get: Effect.succeed(""), set: () => Effect.void }, minHeight: 40, maxHeight: 40
      })))))))
    expect(at(100, 60)).toBe(named("0"))
    // The list goes from 40 to 160 pixels, and the second field from 120 to 200.
    expect(at(100, 150)).toBe(named("1"))
    expect(at(100, 180)).not.toBe(named("1"))
    yield* touch("touchStart", { x: 100, y: 130, id: 1 })
    yield* frame
    expect(document.activeElement).not.toBe(named("1"))
    yield* touch("touchMove", { x: 100, y: 90, id: 1 })
    yield* frame
    yield* touch("touchEnd")
    yield* frame
    yield* frame
    expect(named("1").getBoundingClientRect().y).toBeLessThan(100)
    expect(document.activeElement).not.toBe(named("1"))
    for (let i = 0; i < 90; i++) yield* frame
    const { top, bottom } = named("2").getBoundingClientRect(), y = (Math.max(top, 40) + Math.min(bottom, 160)) / 2
    expect(at(20, y)).toBe(named("2"))
    yield* touch("touchStart", { x: 20, y, id: 1 })
    yield* touch("touchEnd")
    yield* frame
    yield* frame
    expect(document.activeElement).toBe(named("2"))
  }))

  it.live("a field is as large as its camera shows it, as faded as what it is in, and not cut by a list when it lies over it", () => Effect.gen(function*() {
    const plain = { value: { get: Effect.succeed(""), set: () => Effect.void }, ...half } as const
    const { named } = yield* opened(() => list(
      Node.box("World", Effect.andThen(Draw2D.layer, Draw2D.Camera.add("Camera", { zoom: 0.5 })), Effect.andThen(
        Draw2D.item({ opacity: 0.5 }), Node.box("Sign", Node2D.place({ x: 10, y: 0 }), UI.TextField.add("Far", { label: "Far", ...plain }))
      )),
      UI.Scroll.add("List", { label: "List", maxWidth: 60, maxHeight: 20, align: { x: "start", y: "start" } }, list(
        UI.TextField.add("Row", { label: "Row", ...plain }),
        Node.box("Front", Draw2D.layer, UI.TextField.add("Over", { label: "Over", ...plain, align: { x: "start", y: "end" } }))
      ))
    ))
    const far = named("Far"), { x, y, width, height } = far.getBoundingClientRect()
    // The camera looks at the middle, which is at 200, 100 pixels, and shows everything at half its size.
    expect([x, y, width, height]).toEqual([210, 100, 100, 40])
    // In a canvas the renderer fades it.
    expect(getComputedStyle(far).opacity).toBe(held ? "1" : "0.5")
    expect(far.closest("canvas") !== null).toBe(held)
    expect(at(100, 30)).toBe(named("Row"))
    expect(at(100, 60)).not.toBe(named("Row"))
    expect(at(100, 180)).toBe(named("Over"))
  }))

  it.live("a control that is scaled is met where it is drawn, and keeps the focus while nothing is seen of it", () => Effect.gen(function*() {
    let scale: number | { readonly x: number; readonly y: number } = { x: 1.5, y: 0.5 }
    const { log, frame, named } = yield* opened(log => Node.box("Card", Node2D.place({ x: 100, y: 50 }), list(
      field(log, { align: { x: "center", y: "center" }, scale: Effect.sync(() => scale) }),
      button(log, "Go", { align: { x: "center", y: "end" }, margin: { bottom: 30 }, minWidth: 20, maxWidth: 20, minHeight: 10, maxHeight: 10, scale: 2 })
    )))
    const rect = () => { const { x, y, width, height } = named("Name").getBoundingClientRect(); return [x, y, width, height].map(Math.round) }
    // It is 200 by 80 pixels around 200, 100.
    expect(rect()).toEqual([50, 80, 300, 40])
    expect(at(60, 100)).toBe(named("Name"))
    expect(at(200, 70)).not.toBe(named("Name"))
    // This one is 40 by 20 pixels around 200, 30, and made twice as large.
    yield* mouse("mouseMoved", 165, 30)
    yield* mouse("mousePressed", 165, 30, 1)
    yield* frame
    yield* mouse("mouseReleased", 165, 30)
    yield* frame
    yield* frame
    expect(log).toContain("Go")
    named("Name").focus()
    yield* frame
    scale = 0
    yield* frame
    yield* frame
    expect(document.activeElement).toBe(named("Name"))
    expect(at(200, 100)).not.toBe(named("Name"))
    scale = 1
    yield* frame
    yield* frame
    expect(rect()).toEqual([100, 60, 200, 80])
    expect(document.activeElement).toBe(named("Name"))
  }))

  it.live("HTML on a surface is that of the page, and its clicks run in the node that wrote it", () => Effect.gen(function*() {
    const { frame, find, log, element, zoom } = yield* opened(log => list(news, button(log, "Side", { align: { x: "end" } })))
    yield* Effect.promise(() => vi.waitFor(() => expect(find("#like").textContent).toBe("0 likes")))
    const island = find("[data-arcadekit-control=html]"), { width, height } = island.getBoundingClientRect()
    // It is laid out in the units of the surface and drawn as large as the rest.
    expect([width, height, island.clientHeight]).toEqual([200, 120, 60])
    yield* Effect.promise(() => userEvent.click(find("#like")))
    yield* frame
    // The page writes HTML right after the frame.
    yield* Effect.promise(() => vi.waitFor(() => expect(find("#like").textContent).toBe("1 likes")))
    yield* wheel(100, 100, 30)
    yield* Effect.promise(() => vi.waitFor(() => expect(island.scrollTop).toBeGreaterThan(0)))
    yield* frame
    expect(zoom()).toBe(0)
    expect(log).toEqual([])
    expect(element.querySelectorAll("article")).toHaveLength(1)
  }))

  it.live("the focus goes through HTML in the order of the page, and stays there until the player leaves", () => Effect.gen(function*() {
    const { frame, find, named, log } = yield* opened(log => Effect.andThen(Player.anyone.capture([UI.Keys]), UI.Column.add("Menu", { gap: 0 }, list(
      button(log, "First", { minHeight: 15, maxHeight: 15, padding: 0 }), news, button(log, "Last", { minHeight: 15, maxHeight: 15, padding: 0 })
    ))))
    yield* Effect.promise(() => vi.waitFor(() => expect(find("#like")).not.toBe(null)))
    const like = find("#like")
    yield* keyboard("[Tab]")
    yield* frame
    expect(document.activeElement).toBe(named("First"))
    for (let i = 0; i < 3 && document.activeElement?.id !== "like"; i++) yield* keyboard("[Tab]")
    yield* frame
    yield* frame
    expect(document.activeElement).toBe(like)
    yield* keyboard("[Enter]")
    yield* frame
    yield* Effect.promise(() => vi.waitFor(() => expect(find("#like").textContent).toBe("1 likes")))
    expect(log).toEqual([])
    yield* keyboard("[ArrowDown]")
    yield* frame
    expect(document.activeElement).toBe(named("Last"))
  }))

  it.live("HTML goes with its control", () => Effect.gen(function*() {
    let shown: { set: (to: boolean) => Effect.Effect<void> } | undefined
    const { frame, element } = yield* opened(log => Effect.gen(function*() {
      const visible = yield* Node.state(true)
      let next = true
      shown = { set: to => Effect.sync(() => { next = to }) }
      yield* Node.process(Effect.suspend(() => visible.set(next)))
      yield* button(log, "Stay")
      yield* UI.Html.add("Note", { visible: visible.get }, h => h.p("Here"))
    }))
    const texts = () => [...element.querySelectorAll("p")].map(({ textContent }) => textContent)
    yield* Effect.promise(() => vi.waitFor(() => expect(texts()).toEqual(["Here"])))
    yield* shown!.set(false)
    yield* frame
    yield* frame
    expect(texts()).toEqual([])
    yield* shown!.set(true)
    yield* frame
    yield* frame
    yield* Effect.promise(() => vi.waitFor(() => expect(texts()).toEqual(["Here"])))
  }))
})

it.live.each([["Canvas", Canvas.layer], ["Pixi", Pixi.layer]] as const)("%s draws a field at its place among the rest, with what is half transparent over it", ([, renderer]) => Effect.gen(function*() {
  const { handle, find, named } = yield* page(() => list(
    UI.TextField.add("Name", { label: "Name", value: { get: Effect.succeed("\u2588\u2588\u2588\u2588"), set: () => Effect.void }, ...half }),
    Node.box("Shade", Draw2D.layer, Draw2D.Rect.add("Half", { x: 0, y: 0, width: 25, height: 100, fill: "rgba(255, 0, 0, 0.5)" }))
  ), undefined, undefined, renderer)
  const canvas = find("canvas") as HTMLCanvasElement, name = named("Name"), copy = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
  const pixel = (x: number, y: number) => {
    const { width, height } = canvas
    copy.drawImage(canvas, Math.round(x / 400 * width), Math.round(y / 200 * height), 1, 1, 0, 0, 1, 1)
    return [...copy.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  yield* Effect.promise(() => vi.waitFor(() => {
    // The picture of WebGL is gone after its frame.
    present(handle)
    // The blocks that are written there are light, and the skin is dark.
    expect(Math.min(...pixel(60, 40))).toBeGreaterThan(150)
    // Pixi shows it after two paints of the browser, which take seconds on a busy machine.
  }, { timeout: 8000, interval: 16 }))
  const [red, green, blue] = pixel(40, 40), open = pixel(60, 40)
  expect(red).toBeGreaterThan(200)
  expect([green, blue]).toEqual([1, 2].map(i => expect.closeTo(open[i]! / 2, -1)))
  // What only is drawn takes no click.
  expect(at(40, 40)).toBe(name)
  expect(canvas.contains(name)).toBe(true)
}))
