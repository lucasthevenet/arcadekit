/** Where controls go, and what they draw there. Without a browser each letter is half as wide as the font is high. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

type Inside = Effect.Effect<unknown, never, any>
const size = [400, 300] as const

/** A page whose node does this in its `make`. */
function pageOf(make: () => Inside) {
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.asVoid(make()) as Effect.Effect<void> }) {}
  return Browser.surface(Page, { size })
}
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
/** The place of every control with a name, as x, y, width and height. */
const placesOf = (all: readonly UI.Settled[]) => Object.fromEntries(all.filter(one => one.name).map(({ name, rect: { x, y, width, height } }) =>
  [name, [x, y, width, height].map(n => Math.round(n * 1000) / 1000)]))
const places = (make: () => Inside, at?: Story.PaintOptions) => run(Effect.gen(function*() {
  const view = pageOf(make), story = yield* Story.run(view)
  return placesOf(yield* story.ui(view, at).all)
}))
/** Something of a fixed size, by its name. */
const block = (name: string, width: number, height: number, cell: UI.Cell = {}) =>
  Node.box(name, UI.control({ role: "group", label: name, size: { width, height }, ...cell }), Effect.void)
const list = (...all: readonly Inside[]) => Effect.all(all, { discard: true })

type Shape = Canvas.Node
/** What is drawn, with the place of each shape on the surface. */
function drawn(nodes: readonly Shape[], x = 0, y = 0): readonly (readonly [string, number, number, ...unknown[]])[] {
  return nodes.flatMap((node): readonly (readonly [string, number, number, ...unknown[]])[] => {
    switch (node._tag) {
      case "Group": return drawn(node.children, x + (node.transform?.[6] ?? 0), y + (node.transform?.[7] ?? 0))
      case "Camera": return drawn(node.children, x, y)
      case "Rect": return [[node.fill, x + node.x, y + node.y, node.width, node.height]]
      case "Circle": return [[node.fill, x + node.x, y + node.y]]
      case "Text": return [[node.value, x + node.x, y + node.y]]
      case "Sprite": return [["sprite", x + node.x, y + node.y, node.width, node.height, ...node.region]]
      case "Image": return [["image", x + node.x, y + node.y, node.width, node.height]]
      default: return []
    }
  })
}
const painting = (make: () => Inside) => run(Effect.gen(function*() {
  const view = pageOf(make), story = yield* Story.run(view)
  return drawn(story.paint(view) as readonly Shape[])
}))

describe("a control in no container", () => {
  it("fills the surface, or lies in it as it says", async () => {
    expect(await places(() => list(
      block("all", 10, 10), block("corner", 30, 20, { align: { x: "end", y: "end" }, margin: 16 }),
      block("middle", 30, 20, { align: { x: "center", y: "center" }, margin: { left: 10 } }),
      block("wide", 30, 20, { align: { y: "start" }, margin: { left: 5, right: 7 }, maxWidth: 100 }),
      block("large", 500, 20, { align: { x: "center", y: "start" } })
    ))).toEqual({
      all: [0, 0, 400, 300], corner: [354, 264, 30, 20], middle: [190, 140, 30, 20], wide: [5, 0, 100, 20], large: [-50, 0, 500, 20]
    })
  })

  it("is at a point when a place carries it", async () => {
    const on = (name: string, x: UI.Align, y: UI.Align) =>
      Node.box(`${name} at`, Node2D.place({ x: 100, y: 50 }), block(name, 40, 20, { align: { x, y }, margin: 4 }))
    expect(await places(() => list(on("after", "fill", "start"), on("around", "center", "center"), on("over", "center", "end")))).toEqual({
      after: [104, 54, 40, 20], around: [80, 40, 40, 20], over: [80, 26, 40, 20]
    })
  })

  it("has the whole surface in a picture of its own, whatever carries that", async () => {
    expect(await places(() => Node.box("Moved", Node2D.place({ x: 100, y: 50 }), Node.box("Over", Draw2D.layer, block("hud", 40, 20)))))
      .toEqual({ hud: [0, 0, 400, 300] })
  })

  it("is where the camera of its picture shows it", async () => {
    expect(await places(() => list(
      Node.box("Eye", Node2D.place({ x: 100, y: 100 }), Draw2D.Camera.add("Camera", { zoom: 2 })),
      Node.box("At", Node2D.place({ x: 110, y: 100 }), block("tag", 40, 20)),
      Node.box("Hud", Draw2D.layer, block("hud", 40, 20, { align: { x: "start", y: "start" } }))
    ))).toEqual({ tag: [220, 150, 80, 40], hud: [0, 0, 40, 20] })
  })

  it("goes with the game node it follows, between two ticks, and has the surface when that one has no place", () => run(Effect.gen(function*() {
    class Tank extends Node.Service<Tank>()("Tank", {
      make: Effect.fnUntraced(function*() {
        const at = yield* Node2D.place({ x: 100, y: 100 })
        yield* Node.process(at.update(now => ({ ...now, x: now.x + 10 })))
        return {}
      })
    }) {}
    class Bank extends Node.Service<Bank>()("Bank", { make: () => Effect.succeed({}) }) {}
    class Game extends Node.Service<Game>()("Game", { make: () => Effect.andThen(Tank.add("Tank"), Bank.add("Bank")) }) {}
    class Tag extends Node.Service<Tag>()("Tag", { make: (_: object) => block("tag", 40, 20, { align: { x: "center", y: "end" } }) }) {}
    class Money extends Node.Service<Money>()("Money", { make: (_: object) => block("money", 40, 20, { align: { x: "end", y: "end" } }) }) {}
    class Row extends Node.Service<Row>()("Row", { make: (_: object) => block("row", 40, 20) }) {}
    const view = pageOf(() => Effect.gen(function*() {
      const match = yield* Session.add("Match", Session.local(Node.simulation(Game)))
      yield* Node.follow(Tank, Tag, { in: match })
      yield* Node.follow(Bank, Money, { in: match })
      // In a container it goes where the container says, whatever it follows.
      yield* UI.Column.add("Rows", { align: { x: "start", y: "start" }, padding: 5 }, Node.follow(Tank, Row, { in: match }))
    }))
    const story = yield* Story.run(view)
    yield* story.tick(3)
    expect(placesOf(yield* story.ui(view, { alpha: 0.5 }).all)).toEqual({ tag: [105, 80, 40, 20], money: [360, 280, 40, 20], row: [5, 5, 40, 20] })
  })))
})

describe("a container", () => {
  it("puts its controls one after the other, with their share of the room", async () => {
    expect(await places(() => UI.Column.add("Box", { label: "box", gap: 10, padding: { left: 1, top: 2, right: 3, bottom: 4 } }, list(
      block("a", 50, 20), block("b", 60, 20, { grow: 1 }), block("c", 70, 20, { grow: 3, align: { x: "end", y: "center" }, margin: 5 })
    )))).toEqual({
      box: [0, 0, 400, 300], a: [1, 2, 396, 20], b: [1, 32, 396, 71], c: [322, 194.5, 70, 20]
    })
    expect(await places(() => UI.Row.add("Box", { label: "box", align: { x: "center", y: "center" } }, list(block("a", 50, 20), block("b", 60, 40)))))
      .toEqual({ box: [141, 130, 118, 40], a: [141, 130, 50, 40], b: [199, 130, 60, 40] })
  })

  it("makes less of what can be smaller when there is no room", async () => {
    // 60 letters of 8 want 480, and one line of them is 20 high.
    const text = Array.from({ length: 12 }, () => "word").join(" ")
    expect(await places(() => UI.Row.add("Box", { align: { y: "start" }, gap: 0 }, list(
      UI.Label.add("Text", { text, wrap: true }), block("fixed", 100, 20)
    )))).toEqual({ [text]: [0, 0, 300, 40], fixed: [300, 0, 100, 40] })
  })

  it("puts them in columns as wide as the widest in each", async () => {
    expect(await places(() => UI.Grid.add("Box", { columns: 2, gap: 10, align: { x: "start", y: "start" } }, list(
      block("a", 10, 10), block("b", 50, 20), block("c", 30, 30), block("d", 20, 10), block("e", 5, 5)
    )))).toEqual({ a: [0, 0, 30, 20], b: [40, 0, 50, 20], c: [0, 30, 30, 30], d: [40, 30, 50, 30], e: [0, 70, 30, 5] })
    // A column whose control grows takes what is left.
    expect(await places(() => UI.Grid.add("Box", { columns: 3, gap: 0, align: { y: "start" } }, list(block("a", 10, 10), block("b", 50, 20, { grow: 1 })))))
      .toEqual({ a: [0, 0, 10, 20], b: [10, 0, 390, 20] })
  })

  it("puts them over each other", async () => {
    expect(await places(() => UI.Stack.add("Box", { label: "box", padding: 5, align: { x: "start", y: "start" } }, list(
      block("a", 30, 10), block("b", 10, 40, { align: { x: "center", y: "start" } })
    )))).toEqual({ box: [0, 0, 40, 50], a: [5, 5, 30, 40], b: [15, 5, 10, 40] })
  })

  it("looks through nodes that are no controls, moves what a place moves, and leaves out what is hidden", async () => {
    class Pair extends Node.Service<Pair>()("Pair", {
      make: ({ name }: { readonly name: string }) => list(block(`${name}1`, 10, 10), block(`${name}2`, 10, 10))
    }) {}
    expect(await places(() => UI.Column.add("Box", { gap: 0, align: { x: "start", y: "start" } }, Effect.gen(function*() {
      const pairs = yield* Node.group("Pairs", Pair)
      yield* pairs.spawn({ name: "a" })
      yield* pairs.spawn({ name: "b" })
      yield* block("gone", 10, 10, { visible: false })
      yield* Node.box("Hidden", Draw2D.item({ visible: false }), block("unseen", 10, 10))
      yield* Node.box("Nowhere", Node2D.bind(Effect.succeed(undefined)), block("nowhere", 10, 10))
      yield* Node.box("Shaken", Node2D.place({ x: 3, y: 0 }), block("c", 10, 10))
      yield* block("d", 10, 10)
    })))).toEqual({ a1: [0, 0, 10, 10], a2: [0, 10, 10, 10], b1: [0, 20, 10, 10], b2: [0, 30, 10, 10], c: [3, 40, 10, 10], d: [0, 50, 10, 10] })
  })

  it("can be the node itself, whose parts then go into it, and lies in another one", async () => {
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.layer
        yield* UI.column({ label: "menu", align: { x: "center", y: "center" }, gap: 0 })
        yield* block("title", 100, 20)
        yield* UI.Row.add("Buttons", { gap: 0, align: { x: "end" } }, list(block("yes", 20, 10), block("no", 20, 10)))
      })
    }) {}
    // A picture of its own has the whole surface, also when a container is around it.
    expect(await places(() => Effect.andThen(UI.column({ padding: 50 }), Menu.add("Menu"))))
      .toEqual({ menu: [150, 135, 100, 30], title: [150, 135, 100, 20], yes: [210, 155, 20, 10], no: [230, 155, 20, 10] })
  })

  it("draws nothing of what is not visible", async () => {
    const dot = Draw2D.Circle.add("Dot", { x: 1, y: 1, radius: 1, fill: "dot" })
    expect(await painting(() => list(
      UI.Column.add("Gone", { visible: false, skin: { fill: "skin" } }, dot), UI.Row.add("There", { padding: 3 }, dot)
    ))).toEqual([["dot", 1, 1]])
  })

  it("draws a menu in its own picture, where its layout says", () => run(Effect.gen(function*() {
    const view = pageOf(() => Effect.andThen(
      Node.box("Menu", Effect.andThen(Draw2D.layer, UI.column({ skin: { fill: "menu" }, padding: 0, align: { x: "center", y: "center" } })), block("room", 100, 20)),
      Draw2D.Rect.add("Late", { x: 0, y: 0, width: 400, height: 300, fill: "late" })
    ))
    const story = yield* Story.run(view)
    expect(drawn(story.paint(view) as readonly Shape[])).toEqual([["late", 0, 0, 400, 300], ["menu", 150, 140, 100, 20]])
  })))

  it("asks for what is bound before each drawing", () => run(Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const wide = yield* Node.state(10), right = yield* Node.state(false)
        yield* UI.row({ gap: wide.get, align: { x: Effect.map(right.get, now => now ? "end" as const : "start" as const) } })
        yield* block("a", 10, 10)
        yield* Node.box("b", UI.control({ role: "group", label: "b", size: Effect.map(wide.get, width => ({ width, height: 5 })) }), Effect.void)
        return { change: Effect.andThen(wide.set(30), right.set(true)) }
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    expect(placesOf(yield* story.ui(view).all)).toMatchObject({ a: [0, 0, 10, 300], b: [20, 0, 10, 300] })
    yield* story.click(Page, page => page.change)
    expect(placesOf(yield* story.ui(view).all)).toMatchObject({ a: [330, 0, 10, 300], b: [370, 0, 30, 300] })
  })))
})

describe("a control of your own", () => {
  it("knows its size, and gives what lies in it all of its room", async () => {
    class Card extends Node.Service<Card>()("Card", {
      make: Effect.fnUntraced(function*() {
        const { size } = yield* UI.control({ role: "group", label: "card", size: { width: 60, height: 40 }, align: { x: "end", y: "start" } })
        yield* Draw2D.Circle.add("Far", { x: Effect.map(size, now => now.width), y: Effect.map(size, now => now.height), radius: 1, fill: "far" })
        yield* block("in it", 10, 10, { align: { x: "center", y: "end" } })
        yield* Node.box("Point", Node2D.place({ x: 1, y: 2 }), block("at", 10, 10))
      })
    }) {}
    expect(await places(() => Card.add("Card"))).toEqual({ card: [340, 0, 60, 40], "in it": [365, 30, 10, 10], at: [341, 2, 10, 10] })
    expect(await painting(() => Card.add("Card"))).toEqual([["far", 400, 40]])
  })

  it("is refused twice on one node, and with numbers that are none", async () => {
    await expect(places(() => Effect.andThen(UI.column({}), UI.row({})))).rejects.toThrow("is a control already")
    await expect(places(() => UI.row({ gap: -1 }))).rejects.toThrow("Invalid gap")
    await expect(places(() => UI.grid({ columns: 0 }))).rejects.toThrow("Invalid columns")
    await expect(places(() => UI.row({ margin: { left: NaN } }))).rejects.toThrow("Invalid margin")
    await expect(places(() => UI.ProgressBar.add("Bar", { label: "Bar", value: NaN }))).resolves.toBeDefined()
    await expect(painting(() => UI.ProgressBar.add("Bar", { label: "Bar", value: NaN }))).rejects.toThrow("Invalid value")
  })
})

describe("a label", () => {
  const top = { y: "start" } as const
  it("writes its lines where it lies", async () => {
    // One line is 20 high, and is written 16 below its top.
    expect(await painting(() => UI.Label.add("Text", { text: "ab\nabcd", align: { x: "center", y: "start" } })))
      .toEqual([["ab", 192, 16], ["abcd", 184, 36]])
    expect(await painting(() => UI.Label.add("Text", { text: "ab", maxHeight: 40 }))).toEqual([["ab", 0, 26]])
  })

  it("breaks between words, inside one that is too long, and between signs", async () => {
    const lines = async (text: string, maxWidth: number) =>
      (await painting(() => UI.Label.add("Text", { text, wrap: true, maxWidth, align: top }))).map(([text]) => text)
    expect(await lines("one two  three", 56)).toEqual(["one two", "three"])
    expect(await lines("a longword", 40)).toEqual(["a", "longw", "ord"])
    expect(await lines("one\n\ntwo", 100)).toEqual(["one", "two"])
    expect(await lines("日本語、日本", 32)).toEqual(["日本語、", "日本"])
    // A space at the end needs no line of its own.
    expect(await places(() => UI.Label.add("Text", { text: "ab cd ", wrap: true, maxWidth: 40, align: top }))).toEqual({ "ab cd ": [0, 0, 40, 20] })
  })

  it("ends in an ellipsis when it is too long or too high", async () => {
    expect((await painting(() => UI.Label.add("Text", { text: "a long name", maxWidth: 48 })))[0]![0]).toBe("a lon…")
    const high = await painting(() => UI.Label.add("Text", { text: "one two three", wrap: true, maxWidth: 40, maxHeight: 40, align: top }))
    expect(high.map(([text]) => text)).toEqual(["one", "two…"])
  })

  it("is written in the style of the theme around it, and of its own", async () => {
    const styles = (make: () => Inside) => run(Effect.gen(function*() {
      const view = pageOf(make), story = yield* Story.run(view)
      const visit = (nodes: readonly Shape[]): readonly string[] => nodes.flatMap(node =>
        node._tag === "Text" ? [`${node.font} ${node.fill}`] : node._tag === "Group" ? visit(node.children) : [])
      return visit(story.paint(view) as readonly Shape[])
    }))
    const text = { font: "20px serif", color: "red" }
    expect(await styles(() => list(
      UI.Label.add("Plain", { text: "a", style: { color: "blue" } }), UI.Label.add("Heading", { text: "a", heading: 2 }),
      UI.Column.add("Part", {}, UI.Label.add("Other", { text: "a" })).pipe(
        Effect.provideServiceEffect(UI.Theme, Effect.map(UI.Theme, theme => ({ ...theme, text })))
      )
    ))).toEqual(["16px sans-serif blue", "bold 22px sans-serif #f4f6fb", "20px serif red"])
  })
})

describe("pictures and bars", () => {
  const image = { width: 200, height: 100 } as unknown as CanvasImageSource
  it("shows a picture whole, over all of its room, or out of shape", async () => {
    const shown = (fit?: UI.TextureRectProps["fit"]) =>
      painting(() => UI.TextureRect.add("Logo", { image, label: null, ...(fit && { fit }), maxWidth: 100, maxHeight: 100, minHeight: 100 }))
    expect(await shown()).toEqual([["image", 0, 25, 100, 50]])
    expect(await shown("stretch")).toEqual([["image", 0, 0, 100, 100]])
    expect(await shown("cover")).toEqual([["sprite", 0, 0, 100, 100, 50, 0, 100, 100]])
  })

  it("keeps the shape of a picture in a column, and leaves out one that is loading", async () => {
    const picture = (name: string, image: CanvasImageSource | undefined) => UI.TextureRect.add(name, { image, label: name })
    expect(await places(() => UI.Column.add("Box", { maxWidth: 100, gap: 0 }, list(picture("a", image), picture("b", undefined), picture("c", image)))))
      .toEqual({ a: [0, 0, 100, 50], b: [0, 50, 100, 0], c: [0, 50, 100, 50] })
  })

  it("fills a bar as far as its value says, and says the value", () => run(Effect.gen(function*() {
    const bar = (name: string, value: number) =>
      UI.ProgressBar.add(name, { label: name, value, max: 100, track: { fill: "track" }, bar: { fill: name }, align: { x: "start", y: "start" } })
    const view = pageOf(() => list(bar("half", 50), bar("none", 0), bar("over", 130))), story = yield* Story.run(view)
    const clips = (nodes: readonly Shape[]): readonly unknown[] => nodes.flatMap(node =>
      node._tag !== "Group" ? [] : node.clip ? [[node.clip.width, ...node.children.map(one => one._tag === "Rect" && [one.fill, one.width])]] : clips(node.children))
    expect(clips(story.paint(view) as readonly Shape[])).toEqual([[60, ["half", 120]], [120, ["over", 120]]])
    expect((yield* story.ui(view).find("progressbar", "over")).value).toBe(130)
  })))

  it("paints a panel behind what is in it, with borders that keep their size", async () => {
    const skin = { image, region: [0, 0, 30, 30], insets: [10, 10, 10, 10] } as const
    const all = await painting(() => UI.Column.add("Panel", { skin, padding: 0, align: { x: "start", y: "start" } }, list(
      block("room", 100, 50), UI.Column.add("In", { skin: "panel" }, Effect.void)
    )))
    expect(all).toHaveLength(10)
    expect(all.slice(0, 2)).toEqual([["sprite", 0, 0, 10, 10, 0, 0, 10, 10], ["sprite", 10, 0, 80, 10, 10, 0, 10, 10]])
    // The room and the padding of the theme.
    expect(all[9]).toEqual(["#1b2233", 0, 58, 100, 24])
  })
})

it("finds a control by what it is and what it is called, and says what there is", () => run(Effect.gen(function*() {
  const view = pageOf(() => list(UI.Label.add("A", { text: "Go", heading: 1 }), UI.Label.add("B", { text: "Go" }), UI.Label.add("C", { text: "Go" })))
  const story = yield* Story.run(view), { find } = story.ui(view)
  expect((yield* find("heading", "Go")).role).toBe("heading")
  expect(String(yield* Effect.flip(Effect.sandbox(find("text", "Go"))))).toContain("There are 2 text")
  expect(String(yield* Effect.flip(Effect.sandbox(find("text", "Stop"))))).toContain('There is heading "Go", text "Go"')
})))
