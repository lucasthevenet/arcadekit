/** The cursor of menus in HTML, moved with buttons and used as a view does, without a browser. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"
import { AppView, FretKeys, KeyTable, Options, Songs, Title } from "./fixtures/menus/menus.ts"

const run = <A>(test: Effect.Effect<A, unknown, any>) => Effect.runPromise(test.pipe(Effect.scoped) as Effect.Effect<A>)
const { Up, Down, Left, Right, Accept, Cancel } = UI.Keys
const start = Effect.gen(function*() {
  const story = yield* Story.run(AppView)
  yield* story.tick()
  return { story, press: (actions: readonly Input.Pressable[]) => Effect.forEach(actions, action => story.press(0, action)), at: story.read(app => app.at), log: story.read(app => app.log) }
}).pipe(Effect.provide(Input.layer(UI.DefaultKeys, FretKeys)))

/** A menu whose items a test changes, and what its cursor told. */
class List extends Node.Service<List>()("List", {
  make: Effect.gen(function*() {
    // A game that stands still has its menu all the same.
    yield* Node.timeScale(0)
    const items = yield* Node.state<UI.Rows<string>>([]), log = yield* Node.state<readonly string[]>([])
    const menu = yield* UI.cursor(items.get, { start: "gone" }), say = (what: string) => log.update(all => [...all, what])
    yield* Node.connect(menu.moved, say)
    yield* Node.connect(menu.chosen, ({ id, by }) => say(`${by} chose ${id}`))
    yield* Node.connect(menu.turned, ({ id, way }) => say(`${id} ${way}`))
    return { items, menu, log }
  })
}) {}
const listed = (...items: UI.Rows<string>) => Effect.gen(function*() {
  const view = Browser.node(List, h => h.text("")), own = { controls: [UI.DefaultKeys] }
  const story = yield* Story.run(view).pipe(Effect.provide(Input.layerSeats([own, own])))
  const set = (...items: UI.Rows<string>) => Effect.andThen(story.click(List, list => list.items.set(items)), story.tick())
  yield* set(...items)
  return {
    story, set, at: story.read(list => list.menu.at), press: (...actions: readonly Input.Pressable[]) => Effect.forEach(actions, action => story.press(0, action)),
    /** What it told since the last time. */
    told: Effect.andThen(story.tick(), Effect.tap(story.read(list => list.log.get), () => story.click(List, list => list.log.set([]))))
  }
})

describe("a cursor", () => {
  it("goes round, chooses, and is where it was when its menu comes back", () => run(Effect.gen(function*() {
    const { story, press, at, log } = yield* start, title = story.look(Title, title => title.menu.at)
    expect(yield* title).toBe("songs")
    yield* press([Up])
    expect(yield* title).toBe("keys")
    yield* press([Down, Down])
    expect(yield* title).toBe("options")
    expect(yield* log).toEqual(["tick keys", "tick songs", "tick options"])
    yield* press([Accept])
    expect(yield* at).toBe("options")
    yield* press([Cancel])
    expect(yield* title).toBe("options")
  })))

  it("turns an item that has its row for itself, and passes what is left out", () => run(Effect.gen(function*() {
    const { story, press, at } = yield* start
    yield* press([Down, Accept])
    const now = story.look(Options, options => Effect.all([options.menu.at, options.volume, options.calm]))
    yield* press([Left, Left, Right, Down, Right])
    expect(yield* now).toEqual(["calm", 4, true])
    yield* press([Down])
    expect(yield* now).toEqual(["share", 4, true])
    yield* story.click(Options, options => options.online.set(false))
    // What took its place.
    expect(yield* now).toEqual(["back", 4, true])
    yield* story.click(Options, options => options.menu.choose("share"))
    expect(yield* now).toEqual(["back", 4, true])
    yield* press([Up])
    expect(yield* now).toEqual(["calm", 4, true])
    yield* press([Up, Up, Accept])
    expect(yield* at).toBe("title")
  })))

  it("goes along a row of several, and to the nearest one in the next row", () => run(Effect.gen(function*() {
    const { story, press } = yield* start
    yield* press([Up, Accept])
    const now = story.look(KeyTable, table => table.menu.at)
    yield* press([Left])
    expect(yield* now).toBe("Orange")
    yield* press([Down])
    expect(yield* now).toBe("done")
    yield* press([Right, Up, Right])
    expect(yield* now).toBe("Red")
    // The key that answers moves nothing.
    yield* press([Accept])
    yield* story.tap(0, Input.key("ArrowDown"))
    expect(yield* now).toBe("Red")
    expect(yield* story.look(KeyTable, table => table.label("Red"))).toContain("Down")
  })))

  it("uses one signal for what a list previews", () => run(Effect.gen(function*() {
    const { story, press, log } = yield* start
    yield* press([Accept, Down, Right, Up, Up, Right, Accept])
    expect(yield* log).toEqual(["hear song-1", "hear song-0", "hear back", "hear stage", "play stage"])
    expect(yield* story.look(Songs, songs => songs.level)).toBe(2)
  })))

  it("has the keys for its menu and not for the game, for one seat or for everybody", () => run(Effect.gen(function*() {
    const Pad = Input.actions("Pad", { Jump: Input.button() })
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.gen(function*() {
        const { id } = yield* Seat.Me
        return { id, menu: yield* UI.cursor(["a", "b", "c"]) }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const menus = yield* Seat.group("Menus", Menu), jumps = yield* Node.state(0)
        yield* Node.connect(Seat.anyone.pressed(Pad.Jump), () => jumps.update(n => n + 1))
        return { menus, jumps: jumps.get, at: Effect.flatMap(menus.all, all => Effect.forEach(all, ({ menu }) => menu.at)) }
      })
    }) {}
    const keys = [UI.DefaultKeys, Input.bind(Pad, { Jump: [Input.key("Space")] })]
    const other = [Input.bind(UI.Keys, { Up: [], Down: [Input.key("KeyS")], Left: [], Right: [], Accept: [Input.key("KeyE")], Cancel: [] }), Input.bind(Pad, { Jump: [Input.key("KeyE")] })]
    const story = yield* Story.run(Browser.node(Page, h => h.text(""))).pipe(Effect.provide(Input.layerSeats([{ controls: keys }, { controls: other }])))
    yield* story.click(Page, page => page.menus.spawn(Seat.Id.make(0)))
    yield* story.tick()
    yield* story.tap(0, Input.key("Space"))
    expect(yield* story.read(page => page.jumps)).toBe(0)
    yield* story.tap(1, Input.key("KeyE"))
    expect(yield* story.read(page => page.jumps)).toBe(1)
    yield* story.click(Page, page => page.menus.spawn(Seat.Id.make(1)))
    yield* story.tick()
    yield* story.press(0, Down)
    yield* story.press(1, Up)
    expect(yield* story.read(page => page.at)).toEqual(["b", "c"])
  })))

  it("goes to what took the place of an item that is gone, tells it once, and stays there", () => run(Effect.gen(function*() {
    const { at, press, set, story, told } = yield* listed("a", "b", "c", "d", "e")
    // Nobody went to the first one.
    expect([yield* at, yield* told]).toEqual(["a", []])
    yield* press(Down, Down)
    // Its place goes with it when something before it is gone.
    yield* set("b", "c", "d", "e")
    expect([yield* at, yield* told]).toEqual(["c", ["b", "c"]])
    yield* set("b", "d", "e")
    expect([yield* at, yield* told, yield* told]).toEqual(["d", ["d"], []])
    yield* set("b", "c", "d", "e")
    expect([yield* at, yield* told]).toEqual(["d", []])
    yield* set()
    yield* press(Down, Accept)
    expect([yield* at, yield* told]).toEqual([undefined, []])
    yield* set("b", "c", "d")
    expect([yield* at, yield* told]).toEqual(["d", []])
    // A key that comes before the next tick finds it there already.
    yield* story.click(List, list => list.items.set(["b", "c"]))
    yield* press(Accept)
    expect(yield* told).toEqual(["c", "0 chose c"])
  })))

  it("keeps its column through a shorter row, until it goes somewhere else", () => run(Effect.gen(function*() {
    const { press, story, told } = yield* listed(["a", "b", "c"], ["d", "e"], "f")
    yield* press(Right, Right, Down, Down, Left, Up, Up)
    expect(yield* told).toEqual(["b", "c", "e", "f", "f -1", "e", "c"])
    yield* press(Down, Left, Right, Up)
    expect(yield* told).toEqual(["e", "d", "e", "b"])
    yield* press(Right, Down, Down)
    yield* story.click(List, list => list.menu.go("e"))
    yield* press(Up)
    expect(yield* told).toEqual(["c", "e", "f", "e", "b"])
  })))

  it("says whose key chose, and that a click is of its own seat or of the first one", () => run(Effect.gen(function*() {
    const { story, told } = yield* listed("a", "b")
    yield* story.press(1, Accept)
    yield* story.press(0, Accept)
    yield* story.click(List, list => list.menu.choose("b"))
    expect(yield* told).toEqual(["1 chose a", "0 chose a", "b", "0 chose b"])
    class Page extends Node.Service<Page>()("Page", { make: Effect.map(Seat.group("Lists", List), lists => ({ lists })) }) {}
    const own = { controls: [UI.DefaultKeys] }
    const page = yield* Story.run(Browser.node(Page, h => h.text(""))).pipe(Effect.provide(Input.layerSeats([own, own])))
    yield* page.click(Page, ({ lists }) => lists.spawn(Seat.Id.make(1)))
    yield* page.click(List, list => list.items.set(["a"]))
    yield* page.tick()
    yield* page.press(0, Accept)
    yield* page.press(1, Accept)
    yield* page.click(List, list => list.menu.choose("a"))
    expect(yield* page.look(List, list => list.log.get)).toEqual(["1 chose a", "1 chose a"])
  })))

  it("refuses an item that is there twice", () => run(Effect.gen(function*() {
    const { set } = yield* listed("a", "b")
    expect(String(yield* Effect.exit(set("a", ["b", "a"])))).toContain(`List has a cursor with two items "a"`)
    class Two extends Node.Service<Two>()("Two", { make: Effect.asVoid(UI.cursor(["b", "b"])) }) {}
    const exit = yield* Effect.exit(Effect.suspend(() => Story.run(Browser.node(Two, h => h.text("")))).pipe(Effect.provide(Input.layer(UI.DefaultKeys))))
    expect(String(exit)).toContain(`Two has a cursor with two items "b"`)
  })))

  it("uses the keys itself, and leaves the drawn controls in its node to pointers", () => run(Effect.gen(function*() {
    const log: string[] = [], say = (what: string) => Effect.sync(() => void log.push(what))
    const button = (name: string) => Effect.gen(function*() {
      const { pressed } = yield* UI.Button.add(name, { label: name })
      yield* Node.connect(pressed, () => say(name))
    })
    class Dialog extends Node.Service<Dialog>()("Dialog", {
      make: Effect.gen(function*() {
        yield* Seat.anyone.capture("all")
        yield* UI.Column.add("Answers", {}, Effect.andThen(button("Yes"), button("No")))
        yield* Node.connect(Seat.anyone.pressed(Cancel), () => Node.free)
      })
    }) {}
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.gen(function*() {
        const menu = yield* UI.cursor(["a", "b"]), dialogs = yield* Node.group("Dialogs", Dialog), name = yield* Node.state("")
        yield* Node.connect(menu.chosen, ({ id }) => say(id))
        yield* UI.Column.add("Drawn", {}, Effect.andThen(button("One"), UI.TextField.add("Name", { label: "Name", value: name })))
        return { dialogs, name: name.get }
      })
    }) {}
    const view = Browser.surface(Menu, { size: [400, 300] })
    const story = yield* Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(UI.DefaultKeys)])), ui = story.ui(view)
    const tap = (role: "button" | "textbox", name: string) => Effect.flatMap(ui.find(role, name), found => found.tap)
    const press = (...keys: readonly Input.Pressable[]) => Effect.forEach(keys, key => story.press(0, key))
    yield* press(Accept)
    yield* tap("button", "One")
    expect(yield* ui.focused).toBe(undefined)
    yield* press(Down, Accept)
    expect(log.splice(0)).toEqual(["a", "One", "b"])
    yield* tap("textbox", "Name")
    expect(yield* ui.focused).toBe("Name")
    // One that holds back everything has them instead.
    yield* story.click(Menu, menu => menu.dialogs.spawn())
    yield* story.tick()
    yield* press(Down, Accept)
    expect([yield* ui.focused, ...log.splice(0)]).toEqual(["No", "No"])
    yield* press(Cancel, Accept)
    expect(log).toEqual(["b"])
  })))

  it("is one for each node", () => run(Effect.gen(function*() {
    class Two extends Node.Service<Two>()("Two", { make: Effect.andThen(UI.cursor(["a"]), Effect.asVoid(UI.cursor(["b"]))) }) {}
    const exit = yield* Effect.exit(Effect.suspend(() => Story.run(Browser.node(Two, h => h.text("")))).pipe(Effect.provide(Input.layer(UI.DefaultKeys))))
    expect(String(exit)).toContain("has a cursor already")
  })))
})
