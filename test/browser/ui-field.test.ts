/** What the browser shows on a surface itself: a field that a player writes in, and HTML of the page. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Node, Node2D } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { button, keyboard, list, mouse, opened, touch } from "../controls.ts"
import { present } from "../surfaces.ts"

const half = { align: { x: "start", y: "start" }, minWidth: 100, maxWidth: 100, minHeight: 40, maxHeight: 40 } as const
/** A field of 100 by 40 units, which is 200 by 80 pixels, that writes down what is done with it. */
const field = (log: string[], props: Partial<UI.TextFieldProps> = {}, kept = (text: string) => text) => Effect.gen(function*() {
  const name = yield* Node.state("")
  const made = yield* UI.TextField.add("Name", {
    label: "Name", value: { get: name.get, set: text => name.set(kept(text)) }, ...half, ...props
  })
  yield* Node.connect(made.submitted, () => Effect.map(name.get, name => void log.push(`sent ${name}`)))
  yield* Node.connect(Node.pressed(UI.Keys.Cancel), () => Effect.sync(() => void log.push("cancel")))
  return made
}) as Effect.Effect<unknown, never, any>
const input = (element: HTMLElement) => element as HTMLInputElement
const at = (x: number, y: number) => document.elementFromPoint(x, y)
const wheel = (x: number, y: number, deltaY: number) => Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
  type: "mouseWheel", x, y, deltaX: 0, deltaY
} as never))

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
  const { log, frame, named } = yield* opened(log => Effect.andThen(Node.capture([UI.Keys]), UI.Column.add("Menu", { gap: 0 }, list(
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
    class Menu extends Node.Service<Menu>()("Menu", { make: () => Effect.andThen(Node.capture("all"), UI.column({ label: "Menu", skin: "panel", align: { x: "end" } })) }) {}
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
  const { frame, named } = yield* opened(() => Effect.andThen(Node.capture([UI.Keys]), UI.Scroll.add("List", { label: "List", padding: 0, margin: { top: 20, bottom: 20 } },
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
  expect(getComputedStyle(far).opacity).toBe("0.5")
  expect(at(100, 30)).toBe(named("Row"))
  expect(at(100, 60)).not.toBe(named("Row"))
  expect(at(100, 180)).toBe(named("Over"))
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
  const { frame, find, named, log } = yield* opened(log => Effect.andThen(Node.capture([UI.Keys]), UI.Column.add("Menu", { gap: 0 }, list(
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
