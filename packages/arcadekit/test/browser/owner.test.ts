/** A pointer has one owner, from the moment it goes down until it lifts. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Logger } from "effect"
import { cdp } from "vitest/browser"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { mouse, touch } from "../controls.ts"

const Pad = Input.actions("Owner", {
  Boost: Input.button(), Pause: Input.button(),
  Zoom: Input.axis(), Aim: Input.axis()
})
const PadKeys = Input.bind(Pad, {
  Boost: [Input.key("Space"), Input.pointerDown()],
  Pause: [Input.key("KeyP")],
  Zoom: [Input.wheel("y")],
  Aim: [Input.pointer("x")]
})
const Keys = Input.actions("Keys", { Boost: Input.button() })
const DefaultKeys = Input.bind(Keys, { Boost: [Input.key("Space")] })
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const heard = yield* Node.state({ boosts: 0, pauses: 0, zoom: 0 }), held = yield* Node.state(false), aim = yield* Node.state(0)
    const add = (key: "boosts" | "pauses" | "zoom", by = 1) => heard.update(now => ({ ...now, [key]: now[key] + by }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Boost), () => add("boosts"))
    yield* Node.connect(Seat.anyone.pressed(Keys.Boost), () => add("boosts"))
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => add("pauses"))
    yield* Node.process(Effect.gen(function*() {
      const { Aim, Boost, Zoom } = yield* Seat.of(Seat.first).read(Pad)
      yield* held.set(Boost)
      yield* aim.set(Aim)
      yield* add("zoom", Zoom)
    }))
    return { heard: heard.get, held: held.get, aim: aim.get }
  })
}) {}
const Field = Browser.surface(Page, { size: [400, 200] })
const at = (left: number, width = 60) => `position:absolute;box-sizing:border-box;top:0;left:${left}px;width:${width}px;height:40px;margin:0;background:white`
const Hud = Browser.node(Page, h => h.div(
  h.viewport(Field),
  h.button.attr("style", at(0)).on("click", Pad.Boost).children(h.b.attr("style", "display:block;height:30px").children("Boost")),
  h.button.attr("style", at(60)).on("click", Pad.Pause).children("Pause"),
  h.button.attr("style", at(120)).disabled(true).on("click", Pad.Boost).children("Off"),
  h.div.attr("style", at(180)).on("click", Pad.Boost).children("Boost"),
  h.p.attr("style", at(240)).children("Lap 1"),
  h.div.attr("style", at(300) + ";overflow:auto").children(h.div.attr("style", "height:400px").children("Scores"))
))
/** Everything answers a click with a boost, and a button of its own pauses. */
const Around = Browser.node(Page, h => h.div.on("click", Keys.Boost).children(
  h.viewport(Field),
  h.p.attr("style", at(0)).children("Lap 1"),
  h.button.attr("style", at(60)).on("click", Pad.Pause).children("Pause")
))
const Html = Browser.node(Page, h => h.div.attr("style", "height:200px").on("click", Pad.Boost).children(
  h.button.attr("style", at(60)).on("click", Pad.Pause).children("Pause")
))
const Silent = Browser.node(Page, h => h.div.attr("style", "height:200px").children(
  h.button.attr("style", at(60)).on("click", Pad.Pause).children("Pause")
))

/** The same without anything that a pointer presses. */
class Quiet extends Node.Service<Quiet>()("Quiet", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 400, height: 200, fill: "teal" })
    const boosts = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Keys.Boost), () => boosts.update(n => n + 1))
    return { boosts: boosts.get }
  })
}) {}
const QuietField = Browser.surface(Quiet, { size: [400, 200] })
const QuietView = Browser.node(Quiet, h => h.div.on("click", Keys.Boost).children(h.viewport(QuietField)))

/** The page starts here in the window, so there is something beside it. */
const start = 50
const box = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  element.style.cssText = `position:fixed;left:${start}px;top:0;width:400px;height:200px`
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))
const pictured = (element: HTMLElement) => Effect.promise(() => vi.waitFor(() =>
  expect(element.querySelector<HTMLElement>("[data-arcadekit-surface]")?.style.touchAction).toBe("none")))

/** What a player does, in pixels of the page. A tick after each event keeps two presses from becoming one. */
const player = (tick: Effect.Effect<void, any, any>) => {
  const then = (event: Effect.Effect<unknown>) => Effect.andThen(event, Effect.orDie(tick)) as Effect.Effect<void>
  const down = (x: number, y: number) => then(mouse("mousePressed", start + x, y, 1))
  // What a click presses is held for the tick after it.
  const up = (x: number, y: number) => Effect.andThen(then(mouse("mouseReleased", start + x, y)), then(Effect.void))
  const fingers = (type: Parameters<typeof touch>[0], ...points: (readonly [id: number, x: number, y: number])[]) =>
    then(touch(type, ...points.map(([id, x, y]) => ({ id, x: start + x, y }))))
  /** The next event of the browser, or none when it does not come soon. */
  const next = (name: string) => new Promise<void>(resolve => {
    window.addEventListener(name, () => resolve(), { once: true, capture: true })
    setTimeout(resolve, 300)
  })
  return {
    down, up, fingers,
    drag: (x: number, y: number) => then(mouse("mouseMoved", start + x, y, 1)),
    move: (x: number, y: number) => then(mouse("mouseMoved", start + x, y)),
    click: (x: number, y: number) => Effect.andThen(down(x, y), up(x, y)),
    tap: (x: number, y: number) => Effect.gen(function*() {
      yield* fingers("touchStart", [1, x, y])
      const clicked = next("click")
      yield* fingers("touchEnd")
      yield* Effect.andThen(then(Effect.promise(() => clicked)), then(Effect.void))
    }),
    wheel: (x: number, y: number) => then(Effect.promise(async () => {
      const turned = next("wheel")
      await cdp().send("Input.dispatchMouseEvent", { type: "mouseWheel", x: start + x, y, deltaX: 0, deltaY: 50 } as never)
      await turned
    }))
  }
}
const opened = Effect.fnUntraced(function*(view: typeof Hud, shows = true) {
  const element = yield* box, said: string[] = []
  const handle = yield* Browser.attach(view, element).pipe(
    Effect.provide([Canvas.layer, Logger.layer([Logger.make(({ message }) => void said.push(String(message)))]), Input.layer(PadKeys, DefaultKeys)])
  )
  if (shows) yield* pictured(element)
  return {
    ...player(handle.tick), said, heard: () => handle.read(page => page.heard), held: () => handle.read(page => page.held),
    aim: () => handle.read(page => page.aim)
  }
})

const spots = [
  ["a button that boosts", 30, 37, 1, 0], ["an icon in that button", 30, 15, 1, 0], ["a button that pauses", 90, 20, 0, 1],
  ["a disabled button", 150, 20, 0, 0], ["a div that boosts", 210, 20, 1, 0], ["a panel", 270, 20, 0, 0],
  ["a list that scrolls", 320, 20, 0, 0], ["the picture", 200, 150, 1, 0]
] as const
for (const by of ["click", "tap"] as const) {
  it.live.each(spots)(`a ${by} on %s is heard once, by whoever has it`, ([, x, y, boosts, pauses]) => Effect.gen(function*() {
    const page = yield* opened(Hud)
    yield* page[by](x, y)
    expect(page.heard()).toEqual({ boosts, pauses, zoom: 0 })
    expect(page.held()).toBe(false)
  }))
}

it.live("the element around a picture hears the clicks beside it, and not those that the game heard", () => Effect.gen(function*() {
  const { click, heard } = yield* opened(Around)
  yield* click(200, 150)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 0 })
  yield* click(30, 20)
  expect(heard()).toMatchObject({ boosts: 2, pauses: 0 })
  yield* click(90, 20)
  expect(heard()).toMatchObject({ boosts: 2, pauses: 1 })
}))

it.live("a drag that ends beside its picture does not click the element around both", () => Effect.gen(function*() {
  const { down, drag, heard, up } = yield* opened(Around)
  yield* down(200, 150)
  yield* drag(30, 20)
  yield* up(30, 20)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 0 })
  // This one belongs to the page, and so does its click.
  yield* down(30, 20)
  yield* drag(200, 150)
  yield* up(200, 150)
  expect(heard()).toMatchObject({ boosts: 2, pauses: 0 })
}))

it.live("the element around a picture hears every click when no action is pressed with a pointer", () => Effect.gen(function*() {
  const element = yield* box
  const handle = yield* Browser.attach(QuietView, element).pipe(Effect.provide([Canvas.layer, Input.layer(DefaultKeys)]))
  yield* pictured(element)
  yield* player(handle.tick).click(200, 150)
  expect(handle.read(page => page.boosts)).toBe(1)
}))

it.live("a drag stays with what it began on", () => Effect.gen(function*() {
  const { down, drag, heard, held, up } = yield* opened(Hud)
  yield* down(200, 150)
  yield* drag(90, 20)
  expect(held()).toBe(true)
  yield* up(90, 20)
  expect(held()).toBe(false)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 0 })
  yield* down(270, 20)
  yield* drag(200, 150)
  expect(held()).toBe(false)
  yield* up(200, 150)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 0 })
  // The pointer is free again.
  yield* down(200, 150)
  expect(held()).toBe(true)
  yield* up(200, 150)
}))

it.live("a mouse over HTML leaves the aim where it left the picture", () => Effect.gen(function*() {
  const { aim, click, move } = yield* opened(Hud)
  yield* move(100, 150)
  expect(aim()).toBe(-0.5)
  yield* move(270, 20)
  expect(aim()).toBe(-0.5)
  yield* click(90, 20)
  expect(aim()).toBe(-0.5)
  yield* move(300, 150)
  expect(aim()).toBe(0.5)
}))

it.live("a press that begins beside the page is not the game's", () => Effect.gen(function*() {
  const { down, drag, heard, held, up } = yield* opened(Hud)
  yield* down(-20, 150)
  yield* drag(200, 150)
  expect(held()).toBe(false)
  yield* up(200, 150)
  expect(heard()).toMatchObject({ boosts: 0 })
}))

it.live("each finger has its own owner", () => Effect.gen(function*() {
  const { fingers, held } = yield* opened(Hud)
  yield* fingers("touchStart", [1, 270, 20])
  expect(held()).toBe(false)
  yield* fingers("touchStart", [1, 270, 20], [2, 200, 150])
  expect(held()).toBe(true)
  yield* fingers("touchMove", [1, 200, 100], [2, 90, 20])
  expect(held()).toBe(true)
  yield* fingers("touchEnd")
  expect(held()).toBe(false)
}))

it.live("a wheel over a list scrolls the list and does not turn the game", () => Effect.gen(function*() {
  const { heard, wheel } = yield* opened(Hud)
  yield* wheel(320, 20)
  expect(heard().zoom).toBe(0)
  yield* wheel(270, 20)
  expect(heard().zoom).toBe(0)
  yield* wheel(200, 150)
  expect(heard().zoom).toBe(0.5)
}))

it.live("a mouse that lifts where nobody hears it is free with its next move", () => Effect.gen(function*() {
  const { aim, down, drag, move, up } = yield* opened(Hud)
  yield* move(100, 150)
  expect(aim()).toBe(-0.5)
  yield* down(270, 20)
  yield* drag(300, 150)
  const before = aim()
  const lost = (event: Event) => event.stopImmediatePropagation()
  window.addEventListener("pointerup", lost, { capture: true })
  yield* up(300, 150)
  window.removeEventListener("pointerup", lost, { capture: true })
  expect(aim()).toBe(before)
  yield* move(300, 150)
  expect(aim()).toBe(0.5)
}))

it.live("a page without a picture answers its own clicks", () => Effect.gen(function*() {
  const { click, heard, said } = yield* opened(Html, false)
  yield* click(200, 150)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 0 })
  yield* click(90, 20)
  expect(heard()).toMatchObject({ boosts: 1, pauses: 1 })
  expect(said).toEqual([])
}))

it.live("a page without a picture says once that nothing hears its pointer", () => Effect.gen(function*() {
  const { click, heard, said } = yield* opened(Silent, false)
  yield* click(90, 20)
  expect(said).toEqual([])
  yield* click(200, 150)
  yield* click(200, 150)
  expect(heard()).toMatchObject({ boosts: 0, pauses: 1 })
  expect(said).toEqual([expect.stringMatching(/Owner\.Boost.*on\("click"/)])
}))
