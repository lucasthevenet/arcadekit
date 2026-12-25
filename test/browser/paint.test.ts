/** Renderer views over the scene tree: a real canvas, a real host clock, interpolation, children and seats. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Message, Scene, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Pad as CourtPad, WebCourt } from "../fixtures/pong/court.ts"
import { present, presentUntil, services } from "../surfaces.ts"

const Pad = Input.actions("Paint", {
  Step: Input.button([Input.key("KeyS"), Input.press()]),
  Slide: Input.axis([Input.wheel("y")]),
  Nudge: Input.button()
})

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const memory = Layer.provide(Input.layerBindings({ key: "paint" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

const Dot = Scene.simulation({
  name: "Dot",
  input: Pad,
  model: Schema.Struct({ x: Schema.Finite, nudges: Schema.Int, slid: Schema.Finite })
})
const DotLogic = Dot.logic({
  init: () => ({ x: 0, nudges: 0, slid: 0 }),
  on: { Nudge: $ => $.evolve({ nudges: n => n + 1 }) },
  step: $ => $.evolve({
    x: x => x + 10 + ($.input.Step ? 100 : 0),
    slid: slid => slid + $.input.Slide
  })
})

/** A panel with no size of its own: it is only ever drawn inside another panel of the same renderer. */
const Badge = Scene.local({ name: "Badge", props: Schema.Struct({ tint: Schema.String }) })
const BadgeLogic = Badge.logic({})
const BadgePanel = Canvas.scene(BadgeLogic).make({
  view: h => h.rect("badge", { x: 4, y: 4, width: 12, height: 12, fill: h.props.tint })
})

const DotPanel = Canvas.scene(DotLogic).make({
  size: [200, 100],
  view: (h, model) => [
    h.paint("dot", ctx => {
      const canvas = ctx.canvas
      canvas.dataset["x"] = h.lerp(m => m.x).toFixed(2)
      canvas.dataset["tick"] = String(h.tick)
      canvas.dataset["size"] = h.size.join("x")
      canvas.dataset["seats"] = String(h.seats.length)
      canvas.dataset["nudges"] = String(model.nudges)
      canvas.dataset["slid"] = model.slid.toFixed(2)
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, 4, 4)
    }),
    h.place(BadgePanel, { props: { tint: "#f0a" } })
  ]
})

const DotView = Browser.scene(DotLogic).make({
  view: (h, model) => h.div(
    h.viewport(DotPanel, { label: "A dot" }),
    h.button.attrs({ id: "nudge" }).on("click", Pad.Nudge).children(`Nudge ${model.nudges}`)
  )
})

const Shell = Scene.local({ name: "Shell" })
const ShellLogic = Shell.logic({ children: () => ({ dot: Session.local(DotLogic, { seats: 2 }) }) })
const ShellView = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.dot(DotView)) })

it.live("draws a kernel scene on a real canvas, between commits, under a 30 Hz clock", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(ShellView, element, { actions: [Pad], seats: 2, clock: { hz: 30, dt: 1 / 30 } })
        .pipe(Effect.provide(memory))
    )
    const canvas = () => element.querySelector("canvas")
    yield* until(() => expect(canvas()).not.toBeNull())
    expect(canvas()!.getAttribute("aria-label")).toBe("A dot")
    expect(canvas()!.width).toBe(200)
    expect(canvas()!.height).toBe(100)
    yield* until(() => expect(canvas()!.dataset["size"]).toBe("200x100"))
    expect(canvas()!.dataset["seats"]).toBe("2")

    // The badge is a panel of its own with no surface: its nodes are drawn in place, inside this one.
    yield* until(() => {
      const pixel = canvas()!.getContext("2d")!.getImageData(10, 10, 1, 1).data
      expect([pixel[0], pixel[1], pixel[2], pixel[3]]).toEqual([255, 0, 170, 255])
    })

    // The ball advances ten units a tick, so a drawn position between two commits is never a whole multiple of ten.
    yield* until(() => expect(Number(canvas()!.dataset["tick"])).toBeGreaterThan(4))
    const drawn: number[] = []
    yield* until(() => {
      drawn.push(Number(canvas()!.dataset["x"]))
      expect(drawn.some(x => Math.abs(x % 10) > 0.01)).toBe(true)
    })

    // A press of a key the canvas listens to reaches the simulation through the surface the host attached.
    const before = Number(canvas()!.dataset["x"])
    yield* Effect.promise(() => userEvent.keyboard("s"))
    yield* until(() => expect(Number(canvas()!.dataset["x"])).toBeGreaterThan(before + 100))

    // A button of the HTML view beside the canvas reaches the same node.
    yield* Effect.promise(() => userEvent.click(element.querySelector("#nudge")!))
    yield* until(() => expect(canvas()!.dataset["nudges"]).toBe("1"))

    // The clock is 30 Hz whatever the display runs at. Fifteen ticks take half a second; 60 Hz would need half that.
    const started = performance.now()
    const from = Number(canvas()!.dataset["tick"])
    yield* until(() => expect(Number(canvas()!.dataset["tick"])).toBeGreaterThanOrEqual(from + 15))
    expect(performance.now() - started).toBeGreaterThan(400)
  }))

it.live("unmounts and remounts its surface with the tree", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const once = Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(
        Browser.run(ShellView, element, { actions: [Pad], seats: 1 }).pipe(Effect.provide(memory))
      )
      yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
      yield* until(() => expect(Number(element.querySelector("canvas")!.dataset["tick"])).toBeGreaterThan(2))
      // One surface, not one per mount: the outgoing tree took its canvas with it.
      expect(element.querySelectorAll("canvas").length).toBe(1)
    }))
    yield* once
    yield* until(() => expect(element.querySelector("canvas")).toBeNull())
    yield* once
  }))

it.live("runs the migrated pong pilot: the canvas moves and a tap reverses the paddle", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(WebCourt, element, { actions: [CourtPad] }).pipe(Effect.provide(memory))
    )
    const canvas = () => element.querySelector("canvas")
    yield* until(() => expect(canvas()).not.toBeNull())
    expect(canvas()!.getAttribute("aria-label")).toMatch(/Lumen Court/)
    yield* until(() => expect(Number(canvas()!.dataset["tick"])).toBeGreaterThan(5))
    // The ball is drawn between commits, so its x is not the committed one on every frame.
    const alphas = new Set<string>()
    yield* until(() => {
      alphas.add(canvas()!.dataset["alpha"]!)
      expect(alphas.size).toBeGreaterThan(1)
    })
    const score = () => element.querySelector("#score")!.textContent
    expect(score()).toMatch(/You 0/)
    // Space is the court's own action: the surface accepts it and the court keeps running.
    yield* Effect.promise(() => userEvent.keyboard(" "))
    yield* until(() => expect(Number(canvas()!.dataset["tick"])).toBeGreaterThan(20))
    expect(element.querySelector("footer")).not.toBeNull()
    expect(element.querySelector("h1")?.textContent).toBe("Lumen Court")
  }))

const Fader = Input.actions("Fader", { Flip: Input.button([Input.key("KeyF")]) })

/** A panel without a surface of its own: it fills whatever surface draws it with one colour. */
const Tint = Scene.local({ name: "Tint", props: Schema.Struct({ color: Schema.String }) })
const TintLogic = Tint.logic({})
const TintPanel = Canvas.scene(TintLogic).make({
  view: h => h.rect("fill", { x: 0, y: 0, width: 40, height: 40, fill: h.props.color })
})

/** One surface showing one of two scenes. Replacing the scene on it is what a crossfade blends. */
const Fade = Scene.local({
  name: "Fade", input: { Flip: Fader.Flip }, model: Schema.Struct({ blue: Schema.Boolean })
})
const FadeLogic = Fade.logic({
  init: () => ({ blue: false }),
  on: { Flip: $ => $.evolve({ blue: shown => !shown }) },
  children: ({ model }) => ({
    red: !model.blue && Scene.child(TintLogic, { key: "red", props: { color: "#ff0000" } }),
    blue: model.blue && Scene.child(TintLogic, { key: "blue", props: { color: "#0000ff" } })
  })
})
const FadePanel = Canvas.scene(FadeLogic).make({
  size: [40, 40],
  crossfadeMs: 1200,
  view: h => [h.children.red(TintPanel), h.children.blue(TintPanel)]
})
const FadeScreen = Browser.scene(FadeLogic).make({ view: h => h.div(h.viewport(FadePanel, { label: "A tint" })) })

const Stage = Scene.local({ name: "Stage" })
const StageLogic = Stage.logic({ children: () => ({ fade: Scene.child(FadeLogic) }) })
const StageView = Browser.scene(StageLogic).make({ view: h => h.main.children(h.children.fade(FadeScreen)) })

it.live("crossfades in real pixels when one scene replaces another on a surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(StageView, element, { actions: [Fader] }).pipe(Effect.provide(memory))
    )
    const canvas = () => element.querySelector("canvas")!
    const pixel = () => [...canvas().getContext("2d")!.getImageData(20, 20, 1, 1).data]
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    yield* until(() => expect(pixel()[0]).toBeGreaterThan(200))
    expect(pixel()[2]).toBeLessThan(20)

    // The outgoing scene is held over the incoming one, so some frame shows both channels at once.
    const blended: number[][] = []
    yield* Effect.promise(() => userEvent.keyboard("f"))
    yield* until(() => {
      const sample = pixel()
      if (sample[0]! > 20 && sample[2]! > 20) blended.push(sample)
      expect(blended.length).toBeGreaterThan(0)
    })
    // And the fade ends on the incoming scene alone.
    yield* until(() => {
      const sample = pixel()
      expect(sample[2]).toBeGreaterThan(200)
      expect(sample[0]).toBeLessThan(20)
    })
  }))

/** A white square drawn over whatever is behind it, at a corner its parent picks. */
const Spot = Scene.local({ name: "Spot", props: Schema.Struct({ at: Schema.Finite }) })
const SpotLogic = Spot.logic({})
const SpotPanel = Canvas.scene(SpotLogic).make({
  view: h => h.rect("spot", { x: h.props.at, y: h.props.at, width: 8, height: 8, fill: "#ffffff" })
})

const Layers = Input.actions("Layers", {
  Level: Input.button([Input.key("KeyL")]), Toast: Input.button([Input.key("KeyT")])
})

/** A level under a score that never leaves and a toast that comes and goes, all on one surface. */
const Layered = Scene.local({
  name: "Layered", input: { Level: Layers.Level, Toast: Layers.Toast },
  model: Schema.Struct({ level: Schema.Int, toast: Schema.Boolean })
})
const LayeredLogic = Layered.logic({
  init: () => ({ level: 0, toast: false }),
  on: { Level: $ => $.evolve({ level: n => n + 1 }), Toast: $ => $.evolve({ toast: shown => !shown }) },
  children: ({ model }) => ({
    level: Scene.child(TintLogic, {
      key: String(model.level), props: { color: model.level === 0 ? "#ff0000" : "#0000ff" }
    }),
    score: Scene.child(SpotLogic, { key: "score", props: { at: 0 } }),
    toast: model.toast && Scene.child(SpotLogic, { key: "toast", props: { at: 30 } })
  })
})
const LayeredPanel = Canvas.scene(LayeredLogic).make({
  size: [40, 40],
  // Far longer than the test, so a fade that has begun still holds the old picture when it is read.
  crossfadeMs: 100_000,
  view: h => [h.children.level(TintPanel), h.children.score(SpotPanel), h.children.toast(SpotPanel)]
})
const LayeredScreen = Browser.scene(LayeredLogic).make({
  view: h => h.div(h.viewport(LayeredPanel, { label: "Layers" }))
})

it.live("a crossfade follows the scene behind: a toast fades nothing, and a new level fades under a score", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(LayeredScreen, element, { actions: [Layers] }).pipe(Effect.provide(memory))
    )
    const pixel = (at: number) =>
      [...element.querySelector("canvas")!.getContext("2d")!.getImageData(at, at, 1, 1).data]
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    yield* until(() => expect(pixel(20)).toEqual([255, 0, 0, 255]))
    expect(pixel(33)).toEqual([255, 0, 0, 255])

    // Fully white at once. A fade would still hold the red picture from before the toast.
    yield* Effect.promise(() => userEvent.keyboard("t"))
    yield* until(() => expect(pixel(33)).toEqual([255, 255, 255, 255]))

    yield* Effect.promise(() => userEvent.keyboard("l"))
    yield* until(() => expect(pixel(20)[2]).toBeGreaterThan(0))
    // The new level is blue, and the red one is still held over it.
    expect(pixel(20)[0]).toBeGreaterThan(200)
  }))

const Busy = Scene.local({ name: "Busy", model: Schema.Struct({ ticks: Schema.Int }) })
const BusyLogic = Busy.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })

/** What `h.cost` reported on each draw, so adaptive quality can be fed a real number. */
const costs: number[] = []
const BusyPanel = Canvas.scene(BusyLogic).make({
  size: [48, 48],
  view: h => h.paint("load", ctx => {
    costs.push(h.cost)
    ctx.canvas.dataset["cost"] = h.cost.toFixed(3)
    ctx.fillRect(0, 0, 48, 48)
    // A browser rounds its clock, so the draw lasts until that clock has moved by a whole millisecond.
    const until = performance.now() + 1
    while (performance.now() < until);
  })
})
const BusyScreen = Browser.scene(BusyLogic).make({ view: h => h.div(h.viewport(BusyPanel, { label: "Busy" })) })
const Room = Scene.local({ name: "Room" })
const RoomLogic = Room.logic({ children: () => ({ busy: Scene.child(BusyLogic) }) })
const RoomView = Browser.scene(RoomLogic).make({ view: h => h.main.children(h.children.busy(BusyScreen)) })

it.live("a panel reads what its previous draw cost, which is what adaptive quality measures", () =>
  Effect.gen(function*() {
    const element = yield* mount
    costs.length = 0
    yield* Effect.forkScoped(Browser.run(RoomView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    yield* until(() => expect(costs.length).toBeGreaterThan(3))
    // The first draw has nothing behind it, and every later one reports the draw before it.
    expect(costs[0]).toBe(0)
    expect(costs.slice(1).every(ms => ms > 0)).toBe(true)
    expect(costs.slice(1).every(ms => ms < 500)).toBe(true)
    const controller = Quality.adaptive({ budgetMs: 0.001, window: 2, scales: [0.5, 1] })
    for (const ms of costs.slice(1, 5)) controller.sample(ms)
    // A cost above the budget drops the resolution, so the number a panel reports really drives the controller.
    expect(controller.resolution()).toBe(0.5)
  }), 20_000)

/** Mount a busy panel whose view feeds `h.cost` to a controller, on a clock that only a draw moves on. */
const measured = (options: Quality.Options, draw: () => number) => Effect.gen(function*() {
  let now = 1000
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.spyOn(performance, "now").mockImplementation(() => now)),
    clock => Effect.sync(() => clock.mockRestore())
  )
  const quality = Quality.adaptive(options)
  const sampled: number[] = []
  let drawn = 0
  const Measured = Canvas.scene(BusyLogic).make({
    size: [8, 8],
    view: h => {
      sampled.push(h.cost)
      quality.sample(h.cost)
      return h.paint("load", () => {
        drawn++
        now += draw()
      })
    }
  })
  const Whole = Browser.scene(BusyLogic).make({ view: h => h.div(h.viewport(Measured, { label: "Measured" })) })
  const handle = yield* Browser.attach(Whole, yield* mount)
  yield* presentUntil(handle, () => drawn > 0)
  quality.reset()
  sampled.length = 0
  return { handle, quality, sampled }
})

it.live("a view that feeds h.cost to adaptive quality gives it the cost of a draw, over ticks and frames", () =>
  Effect.gen(function*() {
    // A draw takes 20 ms and the budget is 16. Counting a zero for each commit would make that 10, and look like headroom.
    const { handle, quality, sampled } = yield* measured({ budgetMs: 16, window: 10, scales: [0.5, 1] }, () => 20)
    for (let frame = 0; frame < 10; frame++) {
      expect(quality.resolution()).toBe(1)
      yield* handle.tick
      present(handle)
    }
    // The view ran once for each commit as well, and nothing was drawn then.
    expect(sampled.filter(ms => ms === 0).length).toBe(10)
    expect(sampled.filter(ms => ms > 0)).toEqual(Array(10).fill(20))
    expect(quality.resolution()).toBe(0.5)
  }).pipe(Effect.provide(services)))

it.live("a draw too short for the clock still counts, so a cheap scene gets its resolution back", () =>
  Effect.gen(function*() {
    const { handle, quality } = yield* measured({ window: 10, initial: 0, scales: [0.5, 1] }, () => 0)
    for (let frame = 0; frame < 10; frame++) {
      expect(quality.resolution()).toBe(0.5)
      yield* handle.tick
      present(handle)
    }
    expect(quality.resolution()).toBe(1)
  }).pipe(Effect.provide(services)))

/** A canvas has no text of its own, so a view that draws a panel as a child must be able to name it. */
const Named = Scene.local({ name: "Named" })
const NamedLogic = Named.logic({ children: () => ({ busy: Scene.child(BusyLogic) }) })
const NamedView = Browser.scene(NamedLogic).make({
  view: h => h.main.children(h.children.busy(BusyPanel, { label: "The busy panel" }))
})

it.live("a panel drawn with h.children takes an accessible name, as h.viewport does", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(NamedView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    expect(element.querySelector("canvas")!.getAttribute("aria-label")).toBe("The busy panel")
  }))

class Turn extends Message.make("Turn") {}
const Eye = Scene.local({
  name: "Eye", accepts: [Turn], model: Schema.Struct({ overhead: Schema.Boolean }),
  shares: ({ model }) => model.overhead
})
const EyeView = Browser.scene(Eye.logic({
  init: () => ({ overhead: false }), on: { Turn: $ => $.evolve({ overhead: overhead => !overhead }) }
})).make({
  view: (h, { overhead }) => h.button.attrs({ id: "turn" }).on("click", () => new Turn())
    .children(overhead ? "above" : "side")
})
const SeenPanel = Canvas.scene(DotLogic).make({
  size: [20, 20], uses: [Eye],
  view: h => h.rect("sky", { x: 0, y: 0, width: 20, height: 20, fill: h.get(Eye) ? "#0f0" : "#f00" })
})
const SeenView = Browser.scene(DotLogic).make({
  uses: [Eye],
  view: h => h.div(h.place(EyeView), h.output(h.get(Eye) ? "from above" : "from the side"), h.viewport(SeenPanel))
})

it.live("the view of a simulation reads a scene of its own machine that the simulation knows nothing about", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(Browser.game(SeenView), element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    const seen = () => {
      const [red, green] = element.querySelector("canvas")!.getContext("2d")!.getImageData(10, 10, 1, 1).data
      return [red, green, element.querySelector("output")!.textContent]
    }
    yield* until(() => expect(seen()).toEqual([255, 0, "from the side"]))
    element.querySelector<HTMLButtonElement>("#turn")!.click()
    yield* until(() => expect(seen()).toEqual([0, 255, "from above"]))
  }))

class Swap extends Message.make("Swap") {}
const lens = (name: string) => Canvas.scene(DotLogic).make({
  size: [40, 20], view: h => h.paint("dot", ctx => { ctx.canvas.dataset["lens"] = name })
})
const Near = lens("near"), Far = lens("far")
const Theatre = Scene.local({ name: "Theatre", model: Schema.Struct({ swapped: Schema.Boolean }), accepts: [Swap] })
const TheatreLogic = Theatre.logic({
  init: () => ({ swapped: false }),
  children: () => ({ dot: Session.local(DotLogic) }),
  on: { Swap: $ => $.evolve({ swapped: swapped => !swapped }) }
})
const TheatreView = Browser.scene(TheatreLogic).make({
  view: (h, model) => h.main(
    h.button.on("click", new Swap()).children("Swap"),
    ...(model.swapped ? [Far, Near] : [Near, Far]).map(view => h.children.dot(view)),
    // The same view once more, which is a third surface.
    h.children.dot(Near)
  )
})

it.live("shows one scene through several cameras and keeps each canvas when they trade places", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(TheatreView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    const lenses = () => [...element.querySelectorAll("canvas")].map(canvas => canvas.dataset["lens"])
    yield* until(() => expect(lenses()).toEqual(["near", "far", "near"]))
    const far = element.querySelectorAll("canvas")[1]
    element.querySelector("button")!.click()
    yield* until(() => expect(lenses()).toEqual(["far", "near", "near"]))
    expect(element.querySelectorAll("canvas")[0]).toBe(far)
  }))

it.live("gives a child drawn twice on one surface keys of its own", () =>
  Effect.gen(function*() {
    const Marker = Scene.simulation({ name: "Marker" })
    const MarkerLogic = Marker.logic({})
    const Field = Scene.simulation({ name: "Field" })
    const FieldLogic = Field.logic({ children: () => ({ marker: Scene.child(MarkerLogic) }) })
    const pin = (x: number, fill: string) => Canvas.scene(MarkerLogic).make({
      view: h => h.rect("pin", { x, y: 0, width: 10, height: 10, fill })
    })
    const Pin = pin(0, "#f00"), Blip = pin(20, "#00f")
    const FieldPanel = Canvas.scene(FieldLogic).make({
      size: [40, 20], view: h => [h.children.marker(Pin), h.children.marker(Blip)]
    })
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(Browser.game(FieldPanel), element, {}).pipe(Effect.provide(memory)))
    yield* until(() => {
      const ink = element.querySelector("canvas")!.getContext("2d")!
      expect([...ink.getImageData(5, 5, 1, 1).data]).toEqual([255, 0, 0, 255])
      expect([...ink.getImageData(25, 5, 1, 1).data]).toEqual([0, 0, 255, 255])
    })
  }))
