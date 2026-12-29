/** Controls that scroll, and the children that a node keeps for the items of a list. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

type Inside = Effect.Effect<unknown, never, any>
const Pad = Input.actions("Pad", { One: Input.button(), Two: Input.button() })
const PadKeys = Input.bind(Pad, { One: [], Two: [] })
const opened = (make: (log: string[]) => Inside, size: readonly [number, number] = [200, 100]) => Effect.gen(function*() {
  const log: string[] = []
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.asVoid(make(log)) as Effect.Effect<void> }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys, UI.DefaultKeys))), ui = story.ui(view)
  const seen = Effect.map(ui.all, all => [...new Set(all.filter(({ role, seen }) => (role === "button" || role === "text") && seen).map(({ name }) => name))])
  return { log, story, ui, view, seen, press: (action: keyof typeof UI.Keys) => story.press(0, UI.Keys[action]) }
})
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)

/** Buttons that are 30 high, one under the other without a gap. */
const rows = (log: string[], count: number, name = "Row") => UI.Column.add(`${name}s`, { gap: 0 }, Effect.forEach(Array.from({ length: count }, (_, i) => i), i =>
  Effect.gen(function*() {
    const { pressed } = yield* UI.Button.add(`${name} ${i}`, { label: `${name} ${i}`, minHeight: 30, maxHeight: 30, padding: 0 })
    yield* Node.connect(pressed, () => Effect.sync(() => void log.push(`${name} ${i}`)))
  }), { discard: true }))
const labels = (count: number) => UI.Column.add("Lines", { gap: 0 }, Effect.forEach(Array.from({ length: count }, (_, i) => i), i =>
  UI.Label.add(`Line ${i}`, { text: `Line ${i}` }), { discard: true }))
const all = (nodes: readonly Canvas.Node[]): readonly Canvas.Node[] =>
  nodes.flatMap(node => node._tag === "Group" ? [node, ...all(node.children)] : [node])

describe("a container that scrolls", () => {
  it("shows a part, says what is in sight, and stops at both ends", () => run(Effect.gen(function*() {
    const { ui, seen } = yield* opened(log => UI.Scroll.add("List", { label: "List", padding: 0 }, rows(log, 10)))
    const list = yield* ui.find("group", "List")
    expect(yield* seen).toEqual(["Row 0", "Row 1", "Row 2", "Row 3"])
    expect(yield* ui.find("button", "Row 3")).toMatchObject({ rect: { y: 90, height: 30, width: 200 }, seen: { y: 90, height: 10 } })
    expect((yield* ui.find("button", "Row 4")).seen).toBe(undefined)
    yield* list.wheel({ y: 45 })
    expect(yield* seen).toEqual(["Row 1", "Row 2", "Row 3", "Row 4"])
    expect((yield* ui.find("button", "Row 1")).seen).toMatchObject({ y: 0, height: 15 })
    yield* list.wheel({ y: 1000 })
    expect((yield* ui.find("button", "Row 9")).rect.y).toBe(70)
    yield* list.wheel({ y: -1000 })
    expect((yield* ui.find("button", "Row 0")).rect.y).toBe(0)
  })))

  it("goes as far as the wheel however large it is drawn, and the way of the wheel when it is mirrored", () => run(Effect.gen(function*() {
    const list = (log: string[]) => UI.Scroll.add("List", { label: "List", padding: 0 }, rows(log, 10))
    const scaled = (scale: Draw2D.Item["scale"] & {}) => (log: string[]) => Node.box("Pop", Effect.all([UI.stack({}), Draw2D.item({ scale, pivot: { x: 0, y: 50 } })]), list(log))
    for (const make of [
      scaled({ x: 1, y: 2 }), scaled({ x: 1, y: 0.5 }), scaled({ x: 1, y: -1 }),
      (log: string[]) => Effect.andThen(Draw2D.Camera.add("Camera", { zoom: 2 }), list(log))
    ]) {
      const { ui } = yield* opened(make), top = Effect.map(ui.find("button", "Row 0"), ({ rect }) => rect.y), before = yield* top
      const wheel = (y: number) => Effect.flatMap(ui.find("group", "List"), found => found.wheel({ y }))
      // One that is mirrored shows its end at the top, so it can only go down from where it begins.
      const way = before > 50 ? -1 : 1
      yield* wheel(way * 40)
      expect((yield* top) - before).toBeCloseTo(way * -40)
      yield* wheel(way * -30)
      expect((yield* top) - before).toBeCloseTo(way * -10)
    }
  })))

  it("cuts what it draws, leaves out what is not in sight, and shows how far it is", () => run(Effect.gen(function*() {
    const { story, view, ui } = yield* opened(log => UI.Scroll.add("List", { label: "List", padding: 0 }, rows(log, 10)))
    const texts = () => all(story.paint(view) as readonly Canvas.Node[]).flatMap(node => node._tag === "Text" ? [node.value] : [])
    const thumb = () => all(story.paint(view) as readonly Canvas.Node[]).find(node => node._tag === "Rect" && node.x === 196)
    expect(texts()).toEqual(["Row 0", "Row 1", "Row 2", "Row 3"])
    expect(thumb()).toMatchObject({ y: 0, width: 4 })
    yield* (yield* ui.find("group", "List")).wheel({ y: 200 })
    expect(texts()).toEqual(["Row 6", "Row 7", "Row 8", "Row 9"])
    const now = thumb() as { readonly y: number; readonly height: number }
    expect(now.y + now.height).toBeCloseTo(100)
    expect(all(story.paint(view) as readonly Canvas.Node[]).some(node => node._tag === "Group" && node.clip?.height === 100)).toBe(true)
  })))

  it("has no more than it needs, and nothing to scroll then", () => run(Effect.gen(function*() {
    const { ui, story, view } = yield* opened(log => UI.Column.add("All", { align: { y: "start" } }, UI.Scroll.add("List", { label: "List", maxHeight: 70 }, rows(log, 2))))
    // Its padding is as wide as the line around the control that has the focus.
    expect((yield* ui.find("group", "List")).rect.height).toBe(68)
    expect(all(story.paint(view) as readonly Canvas.Node[]).some(node => node._tag === "Rect" && node.x === 196)).toBe(false)
    const long = yield* opened(log => UI.Column.add("All", { align: { y: "start" } }, UI.Scroll.add("List", { label: "List", maxHeight: 70 }, rows(log, 5))))
    expect((yield* long.ui.find("group", "List")).rect.height).toBe(70)
  })))

  it("keeps what has the focus in sight, until the player scrolls away", () => run(Effect.gen(function*() {
    const { ui, seen, press } = yield* opened(log => Effect.andThen(Seat.anyone.capture([UI.Keys]), UI.Column.add("All", { gap: 0 }, Effect.andThen(
      UI.Scroll.add("List", { label: "List", padding: 0, grow: 1 }, rows(log, 6)), UI.Button.add("Back", { label: "Back", padding: 0, minHeight: 30, maxHeight: 30 })
    ))))
    expect(yield* seen).toEqual(["Row 0", "Row 1", "Row 2", "Back"])
    for (const next of ["Row 1", "Row 2", "Row 3"]) {
      yield* press("Down")
      // The first picture after the key shows all of it.
      expect((yield* ui.find("button", next)).seen?.height).toBe(30)
      expect(yield* ui.focused).toBe(next)
    }
    // Something of the next one is in sight as well.
    expect((yield* ui.find("button", "Row 3")).rect.y).toBeCloseTo(70 - 30 - 8)
    const list = yield* ui.find("group", "List")
    yield* list.wheel({ y: -200 })
    expect(yield* ui.focused).toBe("Row 3")
    expect(yield* seen).toEqual(["Row 0", "Row 1", "Row 2", "Back"])
    for (const next of ["Row 4", "Row 5", "Back", "Row 5"]) {
      yield* press(next === "Row 5" && (yield* ui.focused) === "Back" ? "Up" : "Down")
      expect(yield* ui.focused).toBe(next)
    }
    yield* list.wheel({ y: -200 })
    // From outside, only what is in sight can be reached.
    yield* press("Down")
    expect(yield* ui.focused).toBe("Back")
    yield* list.wheel({ y: -200 })
    yield* press("Up")
    expect(yield* ui.focused).toBe("Row 2")
  })))

  it("goes back when what is in it gets shorter", () => run(Effect.gen(function*() {
    class Line extends Node.Service<Line>()("Line", { make: (item: Node.Reading<number>) =>
      UI.Button.add("Button", { label: Effect.map(item, i => `Row ${i}`), minHeight: 30, maxHeight: 30, padding: 0 }) }) {}
    const items = yield* Effect.sync(() => ({ now: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }))
    const { ui, seen, story } = yield* opened(() => UI.Scroll.add("List", { label: "List", padding: 0 },
      UI.Column.add("Rows", { gap: 0 }, Node.each("Line", Line, Effect.sync(() => items.now), String))))
    yield* (yield* ui.find("group", "List")).wheel({ y: 1000 })
    expect(yield* seen).toEqual(["Row 6", "Row 7", "Row 8", "Row 9"])
    items.now = [0, 1, 2, 3, 4]
    yield* story.tick()
    expect(yield* seen).toEqual(["Row 1", "Row 2", "Row 3", "Row 4"])
    items.now = [0, 1]
    yield* story.tick()
    expect((yield* ui.find("button", "Row 0")).rect.y).toBe(0)
  })))

  it("lets keys go through rows that scroll sideways in a list that scrolls down", () => run(Effect.gen(function*() {
    const { ui, press } = yield* opened(() => Effect.andThen(Seat.anyone.capture([UI.Keys]), UI.Scroll.add("Shelves", { label: "Shelves", padding: 0 },
      UI.Column.add("All", { gap: 0 }, Effect.forEach([0, 1, 2], shelf =>
        UI.Scroll.add(`Shelf ${shelf}`, { label: `Shelf ${shelf}`, axis: "x", padding: 0 }, UI.Row.add("Row", { gap: 0 }, Effect.forEach([0, 1, 2, 3], i =>
          UI.Button.add(`${i}`, { label: `${shelf}/${i}`, minWidth: 80, minHeight: 60 }), { discard: true }))), { discard: true })))))
    const went: (string | undefined)[] = []
    for (const key of ["Right", "Right", "Right", "Down", "Down", "Left", "Up"] as const) {
      yield* press(key)
      went.push(yield* ui.focused)
      expect((yield* ui.find("button", went.at(-1)!)).seen).toMatchObject({ width: 80, height: 60 })
    }
    // Each shelf has its own place, so what is under the last one is what is in sight there, also when that is half of one.
    expect(went).toEqual(["0/1", "0/2", "0/3", "1/2", "2/2", "2/1", "1/1"])
  })))

  it("can have the focus itself when nothing in it can, and keys scroll it", () => run(Effect.gen(function*() {
    const { ui, seen, press } = yield* opened(() => Effect.andThen(Seat.anyone.capture([UI.Keys]), UI.Column.add("All", { gap: 0 }, Effect.andThen(
      UI.Scroll.add("Story", { label: "Story", padding: 0, grow: 1 }, labels(6)), UI.Button.add("Back", { label: "Back", padding: 0, minHeight: 30, maxHeight: 30 })
    ))))
    expect(yield* seen).toEqual(["Line 0", "Line 1", "Line 2", "Line 3", "Back"])
    expect(yield* ui.focused).toBe("Story")
    yield* press("Down")
    yield* press("Down")
    expect(yield* seen).toEqual(["Line 2", "Line 3", "Line 4", "Line 5", "Back"])
    expect(yield* ui.focused).toBe("Story")
    yield* press("Down")
    expect(yield* ui.focused).toBe("Back")
  })))

  it("scrolls what is around it once it is at its end, and sideways with a wheel that only goes down", () => run(Effect.gen(function*() {
    const { ui } = yield* opened(log => UI.Scroll.add("Outer", { label: "Outer", padding: 0 }, UI.Column.add("In", { gap: 0 }, Effect.andThen(
      UI.Scroll.add("Inner", { label: "Inner", padding: 0, maxHeight: 60 }, rows(log, 3)), rows(log, 3, "More")
    ))))
    const inner = yield* ui.find("group", "Inner"), y = Effect.map(ui.find("button", "More 0"), ({ rect }) => rect.y)
    yield* inner.wheel({ y: 40 })
    expect(yield* y).toBe(60)
    yield* inner.wheel({ y: 40 })
    expect(yield* y).toBe(20)
    const flat = yield* opened(() => UI.Scroll.add("Wide", { label: "Wide", axis: "x", padding: 0 },
      UI.Row.add("In", { gap: 0 }, Effect.forEach([0, 1, 2], i => UI.Label.add(`${i}`, { text: `${i}`, minWidth: 100 }), { discard: true }))))
    yield* (yield* flat.ui.find("group", "Wide")).wheel({ y: 70 })
    expect((yield* flat.ui.find("text", "0")).rect.x).toBe(-70)
  })))

  it("does not let a press through, and one that is out of sight cannot be pressed", () => run(Effect.gen(function*() {
    const { log, ui } = yield* opened(log => UI.Scroll.add("List", { label: "List", padding: 0 }, rows(log, 10)))
    const last = yield* ui.find("button", "Row 9")
    expect(String(yield* Effect.exit(last.tap))).toContain('button "Row 9" is scrolled out of sight')
    yield* last.wheel({ y: 1 }).pipe(Effect.exit)
    yield* (yield* ui.find("group", "List")).wheel({ y: 1000 })
    yield* last.tap
    expect(log).toEqual(["Row 9"])
  })))
})

describe("the children for the items of a list", () => {
  interface Item { readonly id: string; readonly points: number }
  const listed = (first: readonly Item[], then: readonly (readonly Item[])[]) => opened(log => Effect.gen(function*() {
    class Row extends Node.Service<Row>()("Row", {
      make: Effect.fnUntraced(function*(item: Node.Reading<Item>) {
        const { id } = yield* item, presses = yield* Node.state(0)
        log.push(`made ${id}`)
        const text = Effect.gen(function*() {
          const { id, points } = yield* item
          return `${id} ${points} ${yield* presses.get}`
        })
        const { pressed } = yield* UI.Button.add("Press", { label: text, padding: 0 })
        yield* Node.connect(pressed, () => presses.update(n => n + 1))
        yield* Draw2D.Rect.add("Mark", { x: 0, y: 0, width: 1, height: 1, fill: "red" })
      })
    }) {}
    const items = yield* Node.state(first), next = yield* Node.state(0)
    yield* UI.Column.add("Rows", { gap: 0 }, Node.each("Row", Row, items.get, ({ id }) => id))
    yield* Node.connect(Seat.anyone.pressed(Pad.One), () => Effect.gen(function*() {
      yield* items.set(then[yield* next.get]!)
      yield* next.update(n => n + 1)
    }))
  }))

  it("come and go with their items, stand where these do, and keep what they hold", () => run(Effect.gen(function*() {
    const a = { id: "a", points: 1 }, b = { id: "b", points: 2 }, c = { id: "c", points: 3 }
    const { log, story, ui, seen } = yield* listed([a, b], [[c, { ...b, points: 9 }, a], [b], []])
    expect(yield* seen).toEqual(["a 1 0", "b 2 0"])
    yield* (yield* ui.find("button", "b 2 0")).tap
    yield* story.press(0, Pad.One)
    expect((yield* ui.all).filter(({ role }) => role === "button").toSorted((a, b) => a.rect.y - b.rect.y).map(({ name }) => name))
      .toEqual(["c 3 0", "b 9 1", "a 1 0"])
    expect(log).toEqual(["made a", "made b", "made c"])
    yield* story.press(0, Pad.One)
    expect(yield* seen).toEqual(["b 2 1"])
    yield* story.press(0, Pad.One)
    expect(yield* seen).toEqual([])
    expect(log).toHaveLength(3)
  })))

  it("have a key each", () => run(Effect.gen(function*() {
    const a = { id: "a", points: 1 }, { story } = yield* listed([a], [[a, a]])
    expect(String(yield* Effect.exit(story.press(0, Pad.One)))).toContain('Two items of "Row" have the key "a"')
  })))
})
