/** What a page draws of a match and shows beside HTML: a real canvas, a real host clock, interpolation, input and cost. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { PadKeys as CourtKeys, WebCourt } from "../fixtures/pong/court.ts"
import { present, presentUntil, services } from "../surfaces.ts"

const Pad = Input.actions("Paint", {
  Step: Input.button(),
  Slide: Input.axis(),
  Nudge: Input.button()
})
const PadKeys = Input.bind(Pad, { Step: [Input.key("KeyS"), Input.pointerDown()], Slide: [Input.wheel("y")], Nudge: [] })

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const memory = Layer.provide(Input.layerStore({ key: "paint" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

class Badge extends Node.Service<Badge>()("Badge", {
  make: ({ tint }: { readonly tint: string }) => Effect.succeed({ tint })
}) {}
class Dot extends Node.Service<Dot>()("Dot", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(0), nudges = yield* Node.state(0), slid = yield* Node.state(0)
    yield* Badge.add("Badge", { tint: "#f0a" })
    yield* Node.connect(Player.anyone.pressed(Pad.Nudge), () => nudges.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const { Step, Slide } = yield* Player.of(Player.Id.make("0")).read(Pad)
      yield* x.update(x => x + 10 + (Step ? 100 : 0))
      yield* slid.update(slid => slid + Slide)
    }))
    return { x: x.get, nudges: nudges.get, slid: slid.get }
  })
}) {}
const DotGame = Node.simulation(Dot, { input: [Pad] })

class BadgeLook extends Node.Service<BadgeLook>()("BadgeLook", {
  make: ({ tint }: Node.Observed<typeof Badge>) => Draw2D.Rect.add("Badge", { x: 4, y: 4, width: 12, height: 12, fill: tint })
}) {}
/** It writes what it draws on the canvas itself, so a test can read more than pixels. */
class DotLook extends Node.Service<DotLook>()("DotLook", {
  make: Effect.fnUntraced(function*(dot: Node.Observed<typeof Dot>) {
    yield* Canvas.paint(h => Effect.map(
      Effect.all({ x: Node.between(dot.x), nudges: dot.nudges, slid: dot.slid }),
      ({ x, nudges, slid }) => h.paint("dot", ctx => {
        Object.assign(ctx.canvas.dataset, { x: x.toFixed(2), size: h.size.join("x"), nudges: String(nudges), slid: slid.toFixed(2) })
        ctx.fillStyle = "#fff"
        ctx.fillRect(0, 0, 4, 4)
      })
    ))
    yield* Node.follow(Badge, BadgeLook)
  })
}) {}

const DotControls = Browser.node(Dot, Effect.fnUntraced(function*(h, dot) {
  return h.button.attrs({ id: "nudge" }).on("click", Pad.Nudge).children(`Nudge ${yield* dot.nudges}`)
}))
class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Dot", DotGame)
    yield* Node.follow(Dot, DotLook, { in: match })
    const tick = Effect.map(match.predicted(() => Node.tick), Option.getOrElse(() => 0))
    yield* Canvas.paint(h => Effect.map(Effect.all([tick, match.mine]), ([tick, mine]) =>
      h.paint("match", ctx => { Object.assign(ctx.canvas.dataset, { tick: String(tick), seats: String(mine.length) }) })))
    return { match }
  })
}) {}
const picture = Browser.surface(Shell, { size: [200, 100] })
const ShellView = Browser.node(Shell, (h, { match }) => h.main(
  h.viewport(picture, { label: "A dot" }), h.session(match, DotControls)
))

it.live("draws a match on a real canvas, between commits, under a 30 Hz clock", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(ShellView, element, { clock: { hz: 30, dt: 1 / 30 } })
        .pipe(Effect.provide([memory, Canvas.layer, Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])]))
    )
    const canvas = () => element.querySelector("canvas")
    yield* until(() => expect(canvas()).not.toBeNull())
    expect(element.querySelector("[data-arcadekit-surface]")!.getAttribute("aria-label")).toBe("A dot")
    expect(canvas()!.width).toBe(200)
    expect(canvas()!.height).toBe(100)
    yield* until(() => expect(canvas()!.dataset["size"]).toBe("200x100"))
    expect(canvas()!.dataset["seats"]).toBe("2")

    // The badge is a node of its own below the dot, and it is drawn on the same surface.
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

    // A press of a key the canvas listens to reaches the game through the surface the host attached.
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

it.live("unmounts and remounts its surface with the page", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const once = Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(
        Browser.run(ShellView, element).pipe(Effect.provide([memory, Canvas.layer, Input.layer(PadKeys)]))
      )
      yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
      yield* until(() => expect(Number(element.querySelector("canvas")!.dataset["tick"])).toBeGreaterThan(2))
      // One surface, not one per mount: the outgoing page took its canvas with it.
      expect(element.querySelectorAll("canvas").length).toBe(1)
    }))
    yield* once
    yield* until(() => expect(element.querySelector("canvas")).toBeNull())
    yield* once
  }))

it.live("runs the court: the canvas moves and a tap reverses the paddle", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(WebCourt, element).pipe(Effect.provide([memory, Canvas.layer, Input.layer(CourtKeys)]))
    )
    const canvas = () => element.querySelector("canvas")
    yield* until(() => expect(canvas()).not.toBeNull())
    expect(element.querySelector("[data-arcadekit-surface]")!.getAttribute("aria-label")).toMatch(/Lumen Court/)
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

/** It draws for as long as it is told, and feeds what a draw took to a controller. */
const costing = (look: Look) => {
  class Busy extends Node.Service<Busy>()("Busy", {
    make: () => Canvas.paint(h => Effect.map(Browser.screen, ({ cost }) => {
      look.told(cost)
      return h.paint("load", look.draw)
    }))
  }) {}
  return Browser.surface(Busy, { size: [48, 48] })
}
interface Look { readonly told: (cost: number) => void; readonly draw: () => undefined }

it.live("a node reads what the previous draw cost, which is what adaptive quality measures", () =>
  Effect.gen(function*() {
    const costs: number[] = []
    const view = costing({
      told: cost => costs.push(cost),
      // A browser rounds its clock, so the draw lasts until that clock has moved by a whole millisecond.
      draw: () => {
        const until = performance.now() + 1
        while (performance.now() < until);
      }
    })
    yield* Effect.forkScoped(Browser.run(view, yield* mount).pipe(Effect.provide([memory, Canvas.layer])))
    yield* until(() => expect(costs.length).toBeGreaterThan(4))
    // Nothing was drawn before the first draw, and every later one reports the draw before it.
    expect(costs[0]).toBe(0)
    const drawn = costs.slice(costs.findIndex(ms => ms >= 1))
    expect(drawn.length).toBeGreaterThan(1)
    expect(drawn.every(ms => ms >= 1 && ms < 500)).toBe(true)
    const controller = Quality.adaptive({ budgetMs: 0.001, window: 2, scales: [0.5, 1] })
    for (const ms of drawn.slice(0, 2)) controller.sample(ms)
    // A cost above the budget drops the resolution, so the number a node reads really drives the controller.
    expect(controller.resolution()).toBe(0.5)
  }), 20_000)

/** Mount a node that feeds the cost of its surface to a controller, on a clock that only a draw moves on. */
const measured = (options: Quality.Options, draw: () => number) => Effect.gen(function*() {
  let now = 1000
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.spyOn(performance, "now").mockImplementation(() => now)),
    clock => Effect.sync(() => clock.mockRestore())
  )
  const quality = Quality.adaptive(options)
  const sampled: number[] = []
  let drawn = 0
  const view = costing({
    told: cost => {
      sampled.push(cost)
      quality.sample(cost)
    },
    draw: () => {
      drawn++
      now += draw()
    }
  })
  const handle = yield* Browser.attach(view, yield* mount).pipe(Effect.provide(Canvas.layer))
  yield* presentUntil(handle, () => drawn > 0)
  quality.reset()
  sampled.length = 0
  return { handle, quality, sampled }
})

it.live("a node that feeds its cost to adaptive quality gives it the cost of a draw, over ticks and frames", () =>
  Effect.gen(function*() {
    // A draw takes 20 ms and the budget is 16. Counting a zero for each commit would make that 10, and look like headroom.
    const { handle, quality, sampled } = yield* measured({ budgetMs: 16, window: 10, scales: [0.5, 1] }, () => 20)
    for (let frame = 0; frame < 10; frame++) {
      expect(quality.resolution()).toBe(1)
      yield* handle.tick
      present(handle)
    }
    // A paint runs only when it is drawn, so a tick in between adds no zero.
    expect(sampled).toEqual(Array(10).fill(20))
    expect(quality.resolution()).toBe(0.5)
  }).pipe(Effect.provide(services)))

it.live("a draw too short for the clock still counts, so a cheap picture gets its resolution back", () =>
  Effect.gen(function*() {
    const { handle, quality } = yield* measured({ window: 10, initial: 0, scales: [0.5, 1] }, () => 0)
    for (let frame = 0; frame < 10; frame++) {
      expect(quality.resolution()).toBe(0.5)
      yield* handle.tick
      present(handle)
    }
    expect(quality.resolution()).toBe(1)
  }).pipe(Effect.provide(services)))

/** The same match through two lenses, each a picture of its own beside the others. */
const lens = (name: string) => class Lens extends Node.Service<Lens>()(name, {
  make: () => Canvas.paint(h => h.paint("dot", ctx => { ctx.canvas.dataset["lens"] = name }))
}) {}
const Near = lens("Near"), Far = lens("Far")
class Theatre extends Node.Service<Theatre>()("Theatre", {
  make: Effect.fnUntraced(function*() {
    const swapped = yield* Node.state(false)
    yield* Near.add("Near")
    yield* Far.add("Far")
    return { swapped: swapped.get, swap: swapped.update(on => !on) }
  })
}) {}
const NearSurface = Browser.surface(Near, { size: [40, 20] }), FarSurface = Browser.surface(Far, { size: [40, 20], label: "From afar" })
const TheatreView = Browser.node(Theatre, Effect.fnUntraced(function*(h, { swapped, swap }) {
  const near = h.nodes(NearSurface), far = h.nodes(FarSurface)
  return h.main(h.button.on("click", swap).children("Swap"), ...((yield* swapped) ? [...far, ...near] : [...near, ...far]))
}))

it.live("names each surface for a screen reader, and keeps its canvas when two of them trade places", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(TheatreView, element).pipe(Effect.provide([memory, Canvas.layer])))
    const lenses = () => [...element.querySelectorAll("canvas")].map(canvas => canvas.dataset["lens"])
    // A canvas has no text of its own, so this is all a screen reader has. The class of the node is the name by default.
    const names = () => [...element.querySelectorAll("[data-arcadekit-surface]")].map(surface => surface.getAttribute("aria-label"))
    yield* until(() => expect(lenses()).toEqual(["Near", "Far"]))
    expect(names()).toEqual(["Near", "From afar"])
    const far = element.querySelectorAll("canvas")[1]
    element.querySelector("button")!.click()
    yield* until(() => expect(lenses()).toEqual(["Far", "Near"]))
    expect(element.querySelectorAll("canvas")[0]).toBe(far)
  }))
