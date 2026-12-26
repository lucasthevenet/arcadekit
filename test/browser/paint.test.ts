/** Renderer views of nodes: a real canvas, a real host clock, interpolation, children and seats. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Node, Player, Session } from "arcadekit"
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

/** A node whose view has no size of its own, so another view of the same renderer draws it. */
class Badge extends Node.Service<Badge>()("Badge", {
  make: ({ tint }: { readonly tint: string }) => Effect.succeed({ tint })
}) {}
const BadgePanel = Canvas.node(Badge, (h, { tint }) => h.rect("badge", { x: 4, y: 4, width: 12, height: 12, fill: tint }))

class Dot extends Node.Service<Dot>()("Dot", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(0), nudges = yield* Node.state(0), slid = yield* Node.state(0)
    yield* Badge.add("Badge", { tint: "#f0a" })
    yield* Node.connect(Node.pressed(Pad.Nudge), () => nudges.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const { Step, Slide } = yield* Node.input(Pad, Player.Id.make("0"))
      yield* x.update(x => x + 10 + (Step ? 100 : 0))
      yield* slid.update(slid => slid + Slide)
    }))
    return { x: x.get, nudges: nudges.get, slid: slid.get }
  })
}) {}
const DotGame = Node.simulation(Dot, { input: [Pad] })

const DotPanel = Canvas.node(Dot, { size: [200, 100] }, Effect.fnUntraced(function*(h, dot) {
  const nudges = yield* dot.nudges, slid = yield* dot.slid
  return [
    h.paint("dot", ctx => {
      const canvas = ctx.canvas
      canvas.dataset["x"] = h.lerp(dot => dot.x).toFixed(2)
      canvas.dataset["tick"] = String(h.tick)
      canvas.dataset["size"] = h.size.join("x")
      canvas.dataset["seats"] = String(h.seats.length)
      canvas.dataset["nudges"] = String(nudges)
      canvas.dataset["slid"] = slid.toFixed(2)
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, 4, 4)
    }),
    ...h.nodes(BadgePanel)
  ]
}))

const DotView = Browser.node(Dot, Effect.fnUntraced(function*(h, dot) {
  return h.div(
    h.viewport(DotPanel, { label: "A dot" }),
    h.button.attrs({ id: "nudge" }).on("click", Pad.Nudge).children(`Nudge ${yield* dot.nudges}`)
  )
}))

class Shell extends Node.Service<Shell>()("Shell", {
  make: () => Effect.map(Session.add("Dot", Session.local(DotGame, { seats: 2 })), match => ({ match }))
}) {}
const ShellView = Browser.node(Shell, (h, { match }) => h.main(h.session(match, DotView)))

it.live("draws a node on a real canvas, between commits, under a 30 Hz clock", () =>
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

    // The badge has a view of its own and no surface, so it is drawn on this one.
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
        Browser.run(ShellView, element, { actions: [Pad], seats: 1 }).pipe(Effect.provide(memory))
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
      Browser.run(WebCourt, element, { actions: [CourtPad] }).pipe(Effect.provide([memory, Canvas.layer]))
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

const Fader = Input.actions("Fader", { Flip: Input.button([Input.key("KeyF")]) })

/** It fills whatever surface draws it with one colour. */
class Tint extends Node.Service<Tint>()("Tint", {
  make: ({ color }: { readonly color: string }) => Effect.succeed({ color })
}) {}
const TintPanel = Canvas.node(Tint, (h, { color }) => h.rect("fill", { x: 0, y: 0, width: 40, height: 40, fill: color }))

/** One surface showing one of two nodes. Replacing the node on it is what a crossfade blends. */
class Fade extends Node.Service<Fade>()("Fade", {
  make: Effect.fnUntraced(function*() {
    const blue = yield* Node.state(false), tints = yield* Node.group("Tint", Tint)
    yield* tints.spawn({ color: "#ff0000" })
    yield* Node.connect(Node.pressed(Fader.Flip), Effect.fnUntraced(function*() {
      yield* blue.update(shown => !shown)
      yield* tints.free()
      yield* tints.spawn({ color: (yield* blue.get) ? "#0000ff" : "#ff0000" })
    }))
  })
}) {}
const FadePanel = Canvas.node(Fade, { size: [40, 40], crossfadeMs: 1200 }, h => h.nodes(TintPanel))
const FadeScreen = Browser.node(Fade, h => h.main(h.viewport(FadePanel, { label: "A tint" })))

it.live("crossfades in real pixels when one node replaces another on a surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Browser.run(FadeScreen, element, { actions: [Fader] }).pipe(Effect.provide(memory))
    )
    const canvas = () => element.querySelector("canvas")!
    const pixel = () => [...canvas().getContext("2d")!.getImageData(20, 20, 1, 1).data]
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    yield* until(() => expect(pixel()[0]).toBeGreaterThan(200))
    expect(pixel()[2]).toBeLessThan(20)

    // The outgoing node is held over the incoming one, so some frame shows both channels at once.
    const blended: number[][] = []
    yield* Effect.promise(() => userEvent.keyboard("f"))
    yield* until(() => {
      const sample = pixel()
      if (sample[0]! > 20 && sample[2]! > 20) blended.push(sample)
      expect(blended.length).toBeGreaterThan(0)
    })
    // And the fade ends on the incoming node alone.
    yield* until(() => {
      const sample = pixel()
      expect(sample[2]).toBeGreaterThan(200)
      expect(sample[0]).toBeLessThan(20)
    })
  }))

/** A white square drawn over whatever is behind it, at a corner its parent picks. */
class Spot extends Node.Service<Spot>()("Spot", {
  make: ({ at }: { readonly at: number }) => Effect.succeed({ at })
}) {}
const SpotPanel = Canvas.node(Spot, (h, { at }) => h.rect("spot", { x: at, y: at, width: 8, height: 8, fill: "#ffffff" }))

const Layers = Input.actions("Layers", {
  Level: Input.button([Input.key("KeyL")]), Toast: Input.button([Input.key("KeyT")])
})

/** A level under a score that never leaves and a toast that comes and goes, all on one surface. */
class Layered extends Node.Service<Layered>()("Layered", {
  make: Effect.fnUntraced(function*() {
    const levels = yield* Node.group("Level", Tint), toasts = yield* Node.group("Toast", Spot)
    yield* levels.spawn({ color: "#ff0000" })
    yield* Spot.add("Score", { at: 0 })
    yield* Node.connect(Node.pressed(Layers.Level), () => Effect.andThen(levels.free(), levels.spawn({ color: "#0000ff" })))
    yield* Node.connect(Node.pressed(Layers.Toast), Effect.fnUntraced(function*() {
      if ((yield* toasts.all).length > 0) yield* toasts.free()
      else yield* toasts.spawn({ at: 30 })
    }))
  })
}) {}
// The fade is far longer than the test, so one that has begun still holds the old picture when it is read.
const LayeredPanel = Canvas.node(Layered, { size: [40, 40], crossfadeMs: 100_000 }, h => [
  ...h.nodes(TintPanel), ...h.nodes(SpotPanel)
])
const LayeredScreen = Browser.node(Layered, h => h.div(h.viewport(LayeredPanel, { label: "Layers" })))

it.live("a crossfade follows the node behind: a toast fades nothing, and a new level fades under a score", () =>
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

class Busy extends Node.Service<Busy>()("Busy", {
  make: Effect.fnUntraced(function*() {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { ticks: ticks.get }
  })
}) {}

/** What `h.cost` reported on each draw, so adaptive quality can be fed a real number. */
const costs: number[] = []
const BusyPanel = Canvas.node(Busy, { size: [48, 48] }, h => h.paint("load", ctx => {
  costs.push(h.cost)
  ctx.canvas.dataset["cost"] = h.cost.toFixed(3)
  ctx.fillRect(0, 0, 48, 48)
  // A browser rounds its clock, so the draw lasts until that clock has moved by a whole millisecond.
  const until = performance.now() + 1
  while (performance.now() < until);
}))
const BusyScreen = Browser.node(Busy, h => h.div(h.viewport(BusyPanel, { label: "Busy" })))

it.live("a panel reads what its previous draw cost, which is what adaptive quality measures", () =>
  Effect.gen(function*() {
    const element = yield* mount
    costs.length = 0
    yield* Effect.forkScoped(Browser.run(BusyScreen, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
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
  const Measured = Canvas.node(Busy, { size: [8, 8] }, h => {
    sampled.push(h.cost)
    quality.sample(h.cost)
    return h.paint("load", () => {
      drawn++
      now += draw()
    })
  })
  const Whole = Browser.node(Busy, h => h.div(h.viewport(Measured, { label: "Measured" })))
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
    // The view runs only when it is drawn, so a tick in between adds no zero.
    expect(sampled).toEqual(Array(10).fill(20))
    expect(quality.resolution()).toBe(0.5)
  }).pipe(Effect.provide(services)))

it.live("a draw too short for the clock still counts, so a cheap view gets its resolution back", () =>
  Effect.gen(function*() {
    const { handle, quality } = yield* measured({ window: 10, initial: 0, scales: [0.5, 1] }, () => 0)
    for (let frame = 0; frame < 10; frame++) {
      expect(quality.resolution()).toBe(0.5)
      yield* handle.tick
      present(handle)
    }
    expect(quality.resolution()).toBe(1)
  }).pipe(Effect.provide(services)))

it.live("a surface goes by the class of its node, and a session it draws by the name it is given", () =>
  Effect.gen(function*() {
    class Desk extends Node.Service<Desk>()("Desk", {
      make: Effect.fnUntraced(function*() {
        yield* Busy.add("Busy")
        return { match: yield* Session.add("Match", Session.local(DotGame)) }
      })
    }) {}
    const DeskView = Browser.node(Desk, (h, { match }) =>
      h.main(...h.nodes(BusyPanel), h.session(match, DotPanel, { label: "The dot of the match" })))
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(DeskView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    // A canvas has no text of its own, so this is all a screen reader has.
    const names = () => [...element.querySelectorAll("canvas")].map(canvas => canvas.getAttribute("aria-label"))
    yield* until(() => expect(names()).toEqual(["Busy", "The dot of the match"]))
  }))

it.live("a page shows a match the way this machine wants it, which the match knows nothing about", () =>
  Effect.gen(function*() {
    class Seen extends Node.Service<Seen>()("Seen", {
      make: Effect.fnUntraced(function*() {
        const overhead = yield* Node.state(false)
        const match = yield* Session.add("Dot", Session.local(DotGame))
        return { match, overhead: overhead.get, turn: overhead.update(on => !on) }
      })
    }) {}
    const SeenPanel = Canvas.node(Seen, { size: [20, 20] }, Effect.fnUntraced(function*(h, { match, overhead }) {
      return [
        h.rect("sky", { x: 0, y: 0, width: 20, height: 20, fill: (yield* overhead) ? "#0f0" : "#f00" }),
        ...h.session(match, DotPanel)
      ]
    }))
    const SeenView = Browser.node(Seen, Effect.fnUntraced(function*(h, { overhead, turn }) {
      return h.div(
        h.button.attrs({ id: "turn" }).on("click", turn).children("Turn"),
        h.output((yield* overhead) ? "from above" : "from the side"),
        h.viewport(SeenPanel)
      )
    }))
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(SeenView, element, { actions: [Pad] }).pipe(Effect.provide(memory)))
    const seen = () => {
      const canvas = element.querySelector("canvas")!
      const pixel = (at: number) => [...canvas.getContext("2d")!.getImageData(at, at, 1, 1).data].slice(0, 3)
      return [pixel(18), pixel(10), element.querySelector("output")!.textContent]
    }
    // The sky is the page's and the badge over it is the match's.
    yield* until(() => expect(seen()).toEqual([[255, 0, 0], [255, 0, 170], "from the side"]))
    element.querySelector<HTMLButtonElement>("#turn")!.click()
    yield* until(() => expect(seen()).toEqual([[0, 255, 0], [255, 0, 170], "from above"]))
  }))

const lens = (name: string) => Canvas.node(Dot, { size: [40, 20] }, h =>
  h.paint("dot", ctx => { ctx.canvas.dataset["lens"] = name }))
const Near = lens("near"), Far = lens("far")
class Theatre extends Node.Service<Theatre>()("Theatre", {
  make: Effect.fnUntraced(function*() {
    const swapped = yield* Node.state(false)
    const match = yield* Session.add("Dot", Session.local(DotGame))
    return { match, swapped: swapped.get, swap: swapped.update(on => !on) }
  })
}) {}
const TheatreView = Browser.node(Theatre, Effect.fnUntraced(function*(h, { match, swapped, swap }) {
  return h.main(
    h.button.on("click", swap).children("Swap"),
    ...((yield* swapped) ? [Far, Near] : [Near, Far]).map(view => h.session(match, view)),
    // The same view once more, which is a third surface.
    h.session(match, Near)
  )
}))

it.live("shows one match through several cameras and keeps each canvas when they trade places", () =>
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

it.live("gives a node drawn twice on one surface keys of its own", () =>
  Effect.gen(function*() {
    class Marker extends Node.Service<Marker>()("Marker", { make: () => Effect.succeed({}) }) {}
    class Field extends Node.Service<Field>()("Field", { make: () => Marker.add("Marker") }) {}
    const pin = (x: number, fill: string) =>
      Canvas.node(Marker, h => h.rect("pin", { x, y: 0, width: 10, height: 10, fill }))
    const FieldPanel = Canvas.node(Field, { size: [60, 20] }, h => [
      // Two views in one layer, and one more layer.
      ...h.nodes(pin(0, "#f00"), pin(20, "#00f")), ...h.nodes(pin(40, "#0f0"))
    ])
    const element = yield* mount
    yield* Effect.forkScoped(Browser.run(Browser.game(Node.simulation(Field), FieldPanel), element, {}).pipe(Effect.provide(memory)))
    yield* until(() => {
      const ink = element.querySelector("canvas")!.getContext("2d")!
      expect([...ink.getImageData(5, 5, 1, 1).data]).toEqual([255, 0, 0, 255])
      expect([...ink.getImageData(25, 5, 1, 1).data]).toEqual([0, 0, 255, 255])
      expect([...ink.getImageData(45, 5, 1, 1).data]).toEqual([0, 255, 0, 255])
    })
  }))
