/** Fields that a player writes in, and HTML as a part of a surface, without a browser. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
/** A form with a field for a name, which keeps what `kept` makes of it, and a button under it. */
const form = (props: Partial<UI.TextFieldProps> = {}, kept = (text: string) => text) => Effect.gen(function*() {
  const log: string[] = []
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const name = yield* Node.state("")
      yield* Seat.anyone.capture([UI.Keys])
      yield* UI.column({ gap: 0 })
      const field = yield* UI.TextField.add("Name", {
        label: "Your name", placeholder: "Ada", value: { get: name.get, set: text => name.set(kept(text)) }, ...props
      })
      yield* Node.connect(field.submitted, player => Effect.map(name.get, name => void log.push(`${player}: ${name}`)))
      yield* UI.Button.add("Save", { label: "Save", disabled: Effect.map(name.get, name => name === "") })
      return { name: name.get }
    })
  }) {}
  const view = Browser.surface(Page, { size: [300, 120] }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(UI.DefaultKeys))), ui = story.ui(view)
  const texts = () => all(story.paint(view) as readonly Canvas.Node[]).flatMap(node => node._tag === "Text" ? [node.value] : [])
  return { log, story, ui, texts, name: story.read(page => page.name), field: ui.find("textbox", "Your name") }
})
const all = (nodes: readonly Canvas.Node[]): readonly Canvas.Node[] =>
  nodes.flatMap(node => node._tag === "Group" ? [node, ...all(node.children)] : [node])

describe("a field", () => {
  it("shows what it is for until something is written in it", () => run(Effect.gen(function*() {
    const { texts, field, ui, story } = yield* form()
    expect(texts()).toEqual(["Ada", "Save"])
    expect(yield* field).toMatchObject({ value: "", rect: { width: 300 } })
    yield* (yield* field).type("Grace")
    // The page shows what is written, and not the drawing.
    expect(texts()).toEqual(["Save"])
    expect(yield* field).toMatchObject({ value: "Grace", now: { focused: true } })
    expect(yield* ui.focused).toBe("Your name")
    expect((yield* ui.find("button", "Save")).now.disabled).toBe(false)
    expect(yield* story.read(page => page.name)).toBe("Grace")
  })))

  it("is told Enter and what accepts, and a press only gives it the focus", () => run(Effect.gen(function*() {
    const { log, field, story, ui } = yield* form()
    yield* (yield* field).type("Grace")
    yield* (yield* ui.find("button", "Save")).tap
    expect(yield* ui.focused).toBe("Save")
    yield* (yield* field).tap
    expect(yield* ui.focused).toBe("Your name")
    expect(log).toEqual([])
    yield* (yield* field).enter
    yield* story.press(0, UI.Keys.Accept)
    expect(log).toEqual(["0: Grace", "0: Grace"])
    yield* story.press(0, UI.Keys.Down)
    expect(yield* ui.focused).toBe("Save")
  })))

  it("holds what its state keeps, and no more than it may", () => run(Effect.gen(function*() {
    const upper = yield* form({}, text => text.toUpperCase())
    yield* (yield* upper.field).type("grace")
    expect((yield* upper.field).value).toBe("GRACE")
    const short = yield* form({ maxLength: 3 })
    yield* (yield* short.field).type("grace")
    expect((yield* short.field).value).toBe("gra")
    const wrong = yield* Effect.exit(form({ maxLength: -1 }))
    expect(String(wrong)).toContain("Invalid maxLength -1")
  })))

  it("cannot be written in while it is disabled, and nothing else can be", () => run(Effect.gen(function*() {
    const { field, ui } = yield* form({ disabled: true })
    yield* (yield* field).type("Grace")
    expect((yield* field).value).toBe("")
    const save = yield* ui.find("button", "Save")
    expect(Effect.runSync(Effect.flip(Effect.catchDefect(save.type("x") as Effect.Effect<void>, Effect.fail)))).toMatchObject({
      message: "Nobody can write in button \"Save\""
    })
  })))
})

it("lays out HTML as a control that takes the room of its cell", () => run(Effect.gen(function*() {
  class News extends Node.Service<News>()("News", {
    make: Effect.fnUntraced(function*() {
      yield* UI.column({ gap: 0 })
      yield* UI.Html.add("Article", { grow: 1, margin: 10 }, h => h.p("Open"))
      yield* UI.Button.add("Back", { label: "Back", minHeight: 40, maxHeight: 40 })
    })
  }) {}
  const view = Browser.surface(News, { size: [300, 120] }), story = yield* Story.run(view), ui = story.ui(view)
  const article = yield* ui.find("html", "Article")
  expect(article.rect).toEqual({ x: 10, y: 10, width: 280, height: 60 })
  yield* article.tap
  expect(yield* ui.focused).toBe(undefined)
})))
