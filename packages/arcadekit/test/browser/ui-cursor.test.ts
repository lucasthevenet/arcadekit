/** One cursor for the keys, the mouse, a finger, a gamepad and the browser's focus, in menus of HTML. */
import { expect, it } from "@effect/vitest"
import { Effect, Logger } from "effect"
import { userEvent } from "vitest/browser"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { keyboard, mouse, touch } from "../controls.ts"
import { AppView, FretKeys, KeyTable, Options } from "../fixtures/menus/menus.ts"
import { present, presentUntil, services, stage } from "../surfaces.ts"

/** A made-up gamepad, and the buttons that are down on it. */
const gamepad = Effect.gen(function*() {
  const pad = { buttons: [] as number[] }
  const real = navigator.getGamepads
  yield* Effect.acquireRelease(Effect.sync(() => {
    navigator.getGamepads = () => pad.buttons.length === 0 ? [] : [{
      connected: true, index: 0, id: "pad", mapping: "standard", timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, at) => ({ pressed: pad.buttons.includes(at), touched: false, value: pad.buttons.includes(at) ? 1 : 0 }))
    } as unknown as Gamepad]
  }), () => Effect.sync(() => { navigator.getGamepads = real }))
  return pad
})
const opened = Effect.gen(function*() {
  const element = yield* stage, pad = yield* gamepad
  element.style.cssText = "position:fixed;left:0;top:0;width:500px;height:500px;background:white"
  const handle = yield* Browser.attach(AppView, element).pipe(Effect.provide([services, Input.layer(UI.DefaultKeys, FretKeys)]))
  const tick = Effect.orDie(handle.tick) as Effect.Effect<void>
  const settle = Effect.forEach([1, 2, 3], () => Effect.andThen(tick, Effect.promise(() => new Promise(done => setTimeout(done, 0)))), { discard: true })
  yield* settle
  const find = (id: string) => element.querySelector<HTMLElement>(`#${id}`)!
  const then = (event: Effect.Effect<unknown>) => Effect.andThen(event, settle)
  return {
    element, find, handle, settle,
    keys: (keys: string) => then(keyboard(keys)),
    click: (id: string) => then(Effect.promise(() => userEvent.click(find(id)))),
    hover: (id: string) => then(Effect.promise(() => userEvent.hover(find(id)))),
    tap: (id: string) => {
      const { left, top } = find(id).getBoundingClientRect(), at = { x: left + 5, y: top + 5, id: 1 }
      // A finger stays down for longer than a tick.
      return Effect.andThen(then(touch("touchStart", at)), then(touch("touchEnd")))
    },
    /** A button that stays down for longer than a tick. */
    slowly: (id: string) => {
      const { left, top } = find(id).getBoundingClientRect(), [x, y] = [left + 5, top + 5]
      return Effect.andThen(then(mouse("mousePressed", x, y, 1)), then(mouse("mouseReleased", x, y)))
    },
    pad: (button: number) => Effect.gen(function*() {
      pad.buttons = [button]
      yield* settle
      pad.buttons = [99]
      yield* settle
    }),
    /** What shows the cursor and what has the focus. */
    now: () => [[...element.querySelectorAll("[data-cursor]")].map(({ id }) => id).join(), document.activeElement === document.body ? "" : document.activeElement?.id],
    at: () => handle.read(app => app.at), log: () => handle.read(app => app.log)
  }
})

it.live("keys, a mouse, Tab and a gamepad move one cursor, and the focus is where it is", () => Effect.gen(function*() {
  const { at, hover, keys, log, now, pad } = yield* opened
  // A page that nobody has used takes no focus.
  expect(now()).toEqual(["songs", ""])
  yield* keys("{ArrowDown}")
  expect(now()).toEqual(["options", "options"])
  yield* hover("keys")
  expect(now()).toEqual(["keys", "keys"])
  yield* pad(12)
  expect(now()).toEqual(["options", "options"])
  yield* keys("{Shift>}{Tab}{/Shift}")
  expect(now()).toEqual(["songs", "songs"])
  yield* keys("{Tab}")
  expect(now()).toEqual(["options", "options"])
  expect(log()).toEqual(["tick options", "tick keys", "tick options", "tick songs", "tick options"])
  yield* pad(0)
  expect(at()).toBe("options")
  expect(now()).toEqual(["volume", "volume"])
}))

it.live("a key, a click and a tap each choose once", () => Effect.gen(function*() {
  const { at, click, find, handle, keys, now, tap } = yield* opened
  const calm = () => handle.page.tree.nodes().filter(({ kind }) => kind.key === Options.key).map(() => find("calm").getAttribute("aria-pressed")).join()
  yield* click("options")
  expect(at()).toBe("options")
  yield* keys("{ArrowDown} ")
  expect(calm()).toBe("true")
  yield* keys("{Enter}")
  expect(calm()).toBe("false")
  yield* click("calm")
  expect(calm()).toBe("true")
  yield* keys("{ArrowUp}")
  yield* tap("calm")
  expect([calm(), ...now()]).toEqual(["false", "calm", "calm"])
  // As a screen reader does it.
  find("back").click()
  yield* Effect.orDie(handle.tick) as Effect.Effect<void>
  expect(at()).toBe("title")
}))

it.live("the buttons in a row turn it and keep the focus, and the next key is for the cursor", () => Effect.gen(function*() {
  const { click, find, hover, keys, now, pad, settle } = yield* opened, volume = () => find("volume").getAttribute("aria-valuenow")
  yield* click("options")
  yield* click("less")
  expect([volume(), ...now()]).toEqual(["4", "volume", "less"])
  yield* keys("{ArrowRight}")
  yield* keys("{ArrowRight}")
  expect([volume(), ...now()]).toEqual(["6", "volume", "volume"])
  // Tab goes to a field of the page, which keeps its keys.
  yield* click("name")
  yield* keys("a{ArrowLeft}b")
  expect([(find("name") as HTMLInputElement).value, volume(), ...now()]).toEqual(["ba", "6", "volume", "name"])
  // Neither a mouse that is pushed nor the gamepad of somebody else takes it from there.
  yield* hover("calm")
  expect(now()).toEqual(["calm", "name"])
  yield* pad(12)
  expect(now()).toEqual(["volume", "name"])
  // As a screen reader goes to a button in a row.
  find("less").focus()
  for (let i = 0; i < 3; i++) yield* keys("{Enter}")
  expect([volume(), ...now()]).toEqual(["3", "volume", "less"])
  yield* hover("back")
  expect(now()).toEqual(["back", "back"])
  // The cursor comes with the focus, as when Tab goes backwards into a row.
  find("more").focus()
  yield* settle
  expect([volume(), ...now()]).toEqual(["3", "volume", "more"])
}))

class Form extends Node.Service<Form>()("Form", { make: Effect.map(UI.cursor(["name", "done"]), menu => ({ menu })) }) {}
const FormView = Browser.node(Form, (h, { menu }) => h.div(
  h.input.attrs({ id: "field", ...h.item(menu, "name") }), h.button.attrs({ id: "done", ...h.item(menu, "done") }).children("Done")))

it.live("a field that is an item keeps its keys, and a gamepad leaves it", () => Effect.gen(function*() {
  const element = yield* stage, pad = yield* gamepad
  const handle = yield* Browser.attach(FormView, element).pipe(Effect.provide([services, Input.layer(UI.DefaultKeys)]))
  const settle = Effect.forEach([1, 2, 3], () => Effect.andThen(Effect.orDie(handle.tick) as Effect.Effect<void>, Effect.sleep("5 millis")), { discard: true })
  const now = () => [element.querySelector("[data-cursor]")?.id, document.activeElement?.id]
  yield* settle
  yield* Effect.promise(() => userEvent.click(element.querySelector("#field")!))
  yield* Effect.andThen(keyboard("a{ArrowDown}b"), settle)
  expect([element.querySelector("input")!.value, ...now()]).toEqual(["ab", "field", "field"])
  pad.buttons = [13]
  yield* settle
  expect(now()).toEqual(["done", "done"])
}))

class Short extends Node.Service<Short>()("Short", { make: Effect.map(UI.cursor(["a", "b"]), menu => ({ menu })) }) {}
const ShortView = (html: boolean) => Browser.node(Short, (h, { menu }) => html ? h.button.attrs(h.item(menu, "a")).children("a") : h.p("Drawn"))

it.live("a menu whose view forgot an item says so once, and one that is all drawn does not", () => Effect.gen(function*() {
  const beats = (html: boolean) => Effect.scoped(Effect.gen(function*() {
    const said: string[] = [], logger = Logger.make(({ message }) => { said.push(String(message)) })
    const handle = yield* Browser.attach(ShortView(html), yield* stage).pipe(Effect.provide([services, Input.layer(UI.DefaultKeys), Logger.layer([logger])]))
    const tick = Effect.orDie(handle.tick) as Effect.Effect<void>
    yield* tick
    for (let round = 0; round < 2; round++) {
      yield* keyboard("{ArrowDown}")
      yield* Effect.repeat(tick, { times: 40 })
      yield* keyboard("{ArrowDown}")
      yield* tick
    }
    yield* Effect.sleep("5 millis")
    return said
  }))
  expect(yield* beats(true)).toEqual([
    `The cursor of Page/Short is at "b", and no element shows that. Give one \`h.item(menu, "b")\`, or leave it out of the items.`
  ])
  expect(yield* beats(false)).toEqual([])
}))

it.live("Tab leaves the game after the last item, also when nothing comes after it", () => Effect.gen(function*() {
  const { keys, now, settle } = yield* opened
  yield* keys("{ArrowUp}")
  expect(now()).toEqual(["keys", "keys"])
  yield* keys("{Tab}")
  expect([...now(), document.hasFocus()]).toEqual(["keys", "", false])
  window.focus()
  yield* settle
  expect(now()).toEqual(["keys", "keys"])
}))

it.live("an item that is left out is no use to anybody", () => Effect.gen(function*() {
  const { click, find, handle, keys, now, tap } = yield* opened
  yield* click("options")
  const live = handle.page.tree.nodes().find(({ kind }) => kind.key === Options.key)!
  handle.page.tree.now((live.shape!.of as { online: { set: (on: boolean) => Effect.Effect<void> } }).online.set(false))
  yield* keys("{ArrowDown}")
  yield* keys("{ArrowDown}")
  expect(now()).toEqual(["back", "back"])
  expect([find("share").getAttribute("aria-disabled"), find("share").tabIndex]).toEqual(["true", -1])
  yield* tap("share")
  expect(now()).toEqual(["back", "back"])
}))

it.live("a key that a player binds moves nothing, and Enter on a cap does not click it twice", () => Effect.gen(function*() {
  const { find, handle, keys, now } = yield* opened
  yield* keys("{ArrowUp}{Enter}")
  yield* keys("{ArrowRight}")
  expect(now()).toEqual(["Red", "Red"])
  const waits = () => handle.page.tree.read(handle.page.tree.nodes().find(({ kind }) => kind.key === KeyTable.key)!, (table: { waits: Effect.Effect<unknown> }) => table.waits)
  yield* keys("{Enter}")
  expect(waits()).not.toBe(null)
  yield* keys("{Enter}")
  expect(waits()).toBe(null)
  expect(find("Red").textContent).toContain("Enter")
}))

it.live("a list that is clicked twice, and scrolls to the cursor", () => Effect.gen(function*() {
  const { click, find, hover, keys, log, now, pad, settle, slowly, tap } = yield* opened
  yield* keys("{Enter}")
  yield* hover("song-1")
  expect(now()).toEqual(["song-0", "song-0"])
  yield* slowly("song-1")
  expect([...now(), ...log()]).toEqual(["song-1", "song-1", "hear song-1"])
  yield* click("song-1")
  yield* tap("song-2")
  yield* tap("song-2")
  expect(log()).toEqual(["hear song-1", "play song-1", "hear song-2", "play song-2"])
  // The mouse rests on the list meanwhile.
  yield* hover("song-1")
  for (let i = 0; i < 6; i++) yield* pad(13)
  expect(now()).toEqual(["song-8", "song-8"])
  const list = find("list").getBoundingClientRect(), song = find("song-8").getBoundingClientRect()
  expect(find("list").scrollTop).toBeGreaterThan(0)
  expect(song.bottom).toBeLessThanOrEqual(list.bottom)
  // A screen reader clicks once.
  find("song-4").click()
  yield* settle
  expect([...now(), log().at(-1)]).toEqual(["song-4", "song-4", "play song-4"])
}))

const Pad = Input.actions("Beside", { Jump: Input.button() })
const items = Array.from({ length: 12 }, (_, at) => `item-${at}`)
class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.gen(function*() {
    const { id } = yield* Seat.Me, menu = yield* UI.cursor(items)
    yield* Node.connect(menu.chosen, () => Node.free)
    return { id, menu }
  })
}) {}
/** A game that goes on beside the menu of each person. */
class Game extends Node.Service<Game>()("Game", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 100, height: 50, fill: "teal" })
    const menus = yield* Seat.group("Menus", Menu), jumps = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Seat.anyone.pressed(Pad.Jump), ({ by }) => jumps.update(all => [...all, by]))
    return { menus, jumps: jumps.get }
  })
}) {}
const Field = Browser.surface(Game, { size: [100, 50] })
const MenuView = Browser.node(Menu, (h, { id, menu }) => h.div.attrs({ id: `list-${id}`, style: "height:60px;width:100px;overflow:auto" }).children(
  ...items.map(item => h.button.key(item).attrs({ id: `s${id}-${item}`, style: "display:block;height:30px;margin:0;border:0", ...h.item(menu, item) }).children(item))))
const GameView = Browser.node(Game, h => h.div(h.viewport(Field), h.button.attrs({ id: "beside" }).children("Beside"), ...h.nodes(MenuView)))

it.live("two people have a menu each, and the game has its own keys", () => Effect.gen(function*() {
  const element = yield* stage
  element.style.cssText = "position:fixed;left:0;top:0;width:500px;height:400px;background:white"
  const keysOf = (down: string, accept: string) => [
    Input.bind(UI.Keys, { Up: [], Down: [Input.key(down)], Left: [], Right: [], Accept: [Input.key(accept)], Cancel: [] }), Input.bind(Pad, { Jump: [Input.key(accept)] })]
  const one = keysOf("ArrowDown", "Space"), two = keysOf("KeyS", "Enter")
  const handle = yield* Browser.attach(GameView, element).pipe(Effect.provide([services, Canvas.layer, Input.layerSeats([{ controls: one }, { controls: two }])]))
  const settle = Effect.forEach([1, 2, 3], () => Effect.andThen(Effect.orDie(handle.tick) as Effect.Effect<void>, Effect.sleep("20 millis")), { discard: true })
  const press = (keys: string) => Effect.andThen(keyboard(keys), settle), find = (id: string) => element.querySelector<HTMLElement>(`#${id}`)!
  const open = (seat: number) => Effect.andThen(Effect.sync(() => handle.page.raise({
    _tag: "@arcadekit/raised", source: "", node: handle.page.root.id, doing: (handle.page.root.shape!.of as { menus: { spawn: (seat: number) => unknown } }).menus.spawn(seat)
  })), settle)
  const now = () => [...[...element.querySelectorAll("[data-cursor]")].map(({ id }) => id), document.activeElement?.id], jumps = () => handle.read(game => game.jumps)
  yield* settle
  find("beside").focus()
  yield* open(0)
  yield* press("{ArrowDown}")
  expect(now()).toEqual(["s0-item-1", "s0-item-1"])
  // Enter is a key of the other one, so it does not click what has the focus.
  yield* press("{Enter}")
  expect([...now(), ...jumps()]).toEqual(["s0-item-1", "s0-item-1", 1])
  yield* open(1)
  // Each has the keys that are its own, and the focus goes where the last one did something.
  yield* press("s")
  yield* press("s")
  expect(now()).toEqual(["s0-item-1", "s1-item-2", "s1-item-2"])
  // The list goes on under a mouse that rests on it.
  yield* Effect.promise(() => userEvent.hover(find("s0-item-1")))
  yield* settle
  for (let i = 0; i < 4; i++) yield* press("{ArrowDown}")
  expect(now()).toEqual(["s0-item-5", "s1-item-2", "s0-item-5"])
  expect(find("list-0").scrollTop).toBeGreaterThan(0)
  yield* press("{Enter}")
  expect([...now(), ...jumps()]).toEqual(["s0-item-5", "s0-item-5", 1])
  // The first one closes, and only then Space is for the game.
  yield* press(" ")
  expect(jumps()).toEqual([1])
  yield* press(" ")
  expect(jumps()).toEqual([1, 0])
}))

class Panel extends Node.Service<Panel>()("Panel", {
  make: Effect.fnUntraced(function*({ name, modal }: { readonly name: string; readonly modal: boolean }) {
    if (modal) yield* Seat.anyone.capture("all")
    return { name, menu: yield* UI.cursor(["a", "b", "c"]) }
  })
}) {}
class Stack extends Node.Service<Stack>()("Stack", {
  make: Effect.gen(function*() {
    const panels = yield* Node.group("Panels", Panel)
    yield* panels.spawn({ name: "under", modal: false })
    return { open: (modal: boolean) => panels.spawn({ name: "over", modal }), close: panels.free(({ name }) => name === "over") }
  })
}) {}
const PanelView = Browser.node(Panel, (h, { name, menu }) => h.div(
  ...(["a", "b", "c"] as const).map(id => h.button.attrs({ id: `${name}-${id}`, ...h.item(menu, id) }).children(`${name} ${id}`))))
const StackView = Browser.node(Stack, (h, { open }) => h.div(
  h.button.attrs({ id: "beside" }).children("Beside"), h.button.attrs({ id: "opens" }).on("click", open(false)).children("Open"), ...h.nodes(PanelView)))

it.live("the newest menu has the keys and the focus, and gives them back", () => Effect.gen(function*() {
  const element = yield* stage
  element.style.cssText = "position:fixed;left:0;top:0;width:500px;height:400px;background:white"
  const handle = yield* Browser.attach(StackView, element).pipe(Effect.provide([services, Input.layer(UI.DefaultKeys)]))
  const settle = Effect.forEach([1, 2, 3], () => Effect.andThen(Effect.orDie(handle.tick) as Effect.Effect<void>, Effect.sleep("5 millis")), { discard: true })
  const press = (keys: string) => Effect.andThen(keyboard(keys), settle)
  const click = (id: string) => Effect.andThen(Effect.promise(() => userEvent.click(element.querySelector(`#${id}`)!)), settle)
  const now = () => [...[...element.querySelectorAll("[data-cursor]")].map(({ id }) => id), document.activeElement?.id]
  const run = (what: (stack: Browser.RootOf<typeof StackView>) => Effect.Effect<void>) => Effect.andThen(Effect.sync(() => handle.page.tree.now(what(handle.page.root.shape!.of as never))), settle)
  yield* settle
  // Nobody played before this click.
  expect(now()).toEqual(["under-a", ""])
  yield* click("opens")
  expect(now()).toEqual(["under-a", "over-a", "over-a"])
  yield* run(stack => stack.close)
  expect(now()).toEqual(["under-a", "under-a"])
  yield* click("beside")
  expect(now()).toEqual(["under-a", "beside"])
  yield* press("{ArrowDown}")
  expect(now()).toEqual(["under-b", "under-b"])
  yield* run(stack => stack.open(false))
  yield* press("{ArrowUp}")
  expect(now()).toEqual(["under-b", "over-c", "over-c"])
  // Both can be clicked. The keys stay with the newest one, and so does the focus.
  yield* click("under-a")
  expect(now()).toEqual(["under-a", "over-c", "over-c"])
  yield* run(stack => stack.close)
  expect(now()).toEqual(["under-a", "under-a"])
  // Behind one that holds everything back, nothing is of use to the mouse, and Tab passes it.
  yield* run(stack => stack.open(true))
  yield* click("under-b")
  expect(now()).toEqual(["under-a", "over-a", "over-a"])
  expect(element.querySelector<HTMLElement>("#under-c")!.tabIndex).toBe(-1)
  yield* run(stack => stack.close)
  expect(now()).toEqual(["under-a", "under-a"])
}))

it.live("two games on one page each choose with the keys that they have", () => Effect.gen(function*() {
  const start = (accept: string) => Effect.gen(function*() {
    const element = yield* stage
    const keys = Input.bind(UI.Keys, { Up: [], Down: [], Left: [], Right: [], Accept: [Input.key(accept)], Cancel: [] })
    const handle = yield* Browser.attach(AppView, element).pipe(Effect.provide([services, Input.layer(keys)]))
    yield* Effect.orDie(handle.tick) as Effect.Effect<void>
    return { element, tick: Effect.orDie(handle.tick) as Effect.Effect<void>, at: () => handle.read(app => app.at) }
  })
  const first = yield* start("KeyF"), second = yield* start("Enter")
  second.element.querySelector<HTMLElement>("#songs")!.focus()
  yield* keyboard("{Enter}")
  yield* Effect.andThen(first.tick, second.tick)
  expect([first.at(), second.at()]).toEqual(["title", "songs"])
}))

const drawn = (name: string, then: Effect.Effect<unknown, never, Node.Current>) => Effect.gen(function*() {
  const { pressed } = yield* UI.Button.add(name, { label: name })
  yield* Node.connect(pressed, () => then)
})
class Dialog extends Node.Service<Dialog>()("Dialog", {
  make: Effect.gen(function*() {
    yield* Seat.anyone.capture("all")
    yield* UI.Row.add("Answers", {}, Effect.andThen(drawn("Yes", Node.free), drawn("No", Node.free)))
    yield* Node.connect(Seat.anyone.pressed(UI.Keys.Cancel), () => Node.free)
  })
}) {}
/** A menu that is drawn, and holds the keys until Cancel. */
class Bar extends Node.Service<Bar>()("Bar", {
  make: Effect.gen(function*() {
    yield* Seat.anyone.capture([UI.Keys])
    yield* UI.Row.add("Bar", {}, drawn("Leave", Node.free))
  })
}) {}
/** A menu in HTML over a surface that draws controls of its own. */
class Mixed extends Node.Service<Mixed>()("Mixed", {
  make: Effect.gen(function*() {
    const menu = yield* UI.cursor(["a", "b"]), log = yield* Node.state<readonly string[]>([]), name = yield* Node.state("")
    const dialogs = yield* Node.group("Dialogs", Dialog), bars = yield* Node.group("Bars", Bar), say = (what: string) => log.update(all => [...all, what])
    yield* Node.connect(menu.chosen, ({ id }) => say(id))
    yield* UI.Row.add("Drawn", {}, Effect.andThen(drawn("One", say("One")), UI.TextField.add("Name", { label: "Name", value: name, minWidth: 80, minHeight: 20 })))
    return { menu, log: log.get, name: name.get, ask: dialogs.spawn(), bar: bars.spawn() }
  })
}) {}
const MixedScreen = Browser.surface(Mixed, { size: [200, 100] })
const MixedView = Browser.node(Mixed, (h, { menu }) => h.div(
  h.viewport(MixedScreen), ...(["a", "b"] as const).map(id => h.button.attrs({ id, ...h.item(menu, id) }).children(id))))

it.live("controls that are drawn beside a menu get no keys, and a drawn dialog over it has them all", () => Effect.gen(function*() {
  const element = yield* stage
  element.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;background:white"
  const handle = yield* Browser.attach(MixedView, element).pipe(Effect.provide([services, Canvas.layer, Input.layer(UI.DefaultKeys)]))
  const settle = Effect.forEach([1, 2, 3], () => Effect.gen(function*() {
    yield* Effect.orDie(handle.tick) as Effect.Effect<void>
    yield* Effect.sleep("5 millis")
    present(handle)
  }), { discard: true })
  const press = (keys: string) => Effect.andThen(keyboard(keys), settle), named = (name: string) => element.querySelector<HTMLElement>(`[aria-label="${name}"]`)!
  const click = (name: string) => Effect.gen(function*() {
    const { left, top } = named(name).getBoundingClientRect()
    yield* mouse("mousePressed", left + 5, top + 5, 1)
    yield* mouse("mouseReleased", left + 5, top + 5)
    yield* settle
  })
  const now = () => [element.querySelector("[data-cursor]")!.id, document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.id]
  const log = () => handle.read(menu => menu.log)
  yield* presentUntil(handle, () => named("One") !== null)
  yield* press("{ArrowDown}{Enter}")
  expect([...now(), ...log()]).toEqual(["b", "b", "b"])
  yield* click("One")
  yield* press("{Enter}")
  expect([...now(), ...log()]).toEqual(["b", "b", "b", "One", "b"])
  // Nobody can use the button from there, so Tab passes it.
  expect([named("One").tabIndex, named("Name").tabIndex]).toEqual([-1, 0])
  yield* click("Name")
  yield* press("ab")
  expect([...now(), handle.read(menu => menu.name)]).toEqual(["b", "Name", "ab"])
  yield* press("{ArrowUp}")
  expect(now()).toEqual(["a", "a"])
  const open = (what: "ask" | "bar") => Effect.andThen(Effect.sync(() => handle.page.tree.now(handle.read(menu => Effect.succeed(menu[what])))), settle)
  yield* open("ask")
  expect(now()).toEqual(["a", "Yes"])
  yield* press("{ArrowRight}")
  expect(now()).toEqual(["a", "No"])
  yield* press("{Escape}")
  expect(now()).toEqual(["a", "a"])
  yield* press("{Enter}")
  expect(log().slice(3)).toEqual(["a"])
  // What only has the keys gets the focus when it comes. Tab can go through the menu beside it all the same.
  yield* open("bar")
  expect(now()).toEqual(["a", "Leave"])
  element.querySelector<HTMLElement>("#b")!.focus()
  yield* settle
  expect(now()).toEqual(["b", "b"])
}))
