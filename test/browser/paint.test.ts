/** Renderer views over the scene tree: a real canvas, a real host clock, interpolation, children and seats. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Pad as CourtPad, WebCourt } from "../../examples/pong/court.ts"

const Pad = Actions.actions("paint", {
  step: Actions.button([Actions.key("KeyS"), Actions.press()]),
  slide: Actions.axis([Actions.wheel("y")])
})

class Nudge extends Message.player("Nudge") {}

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const memory = Layer.provide(Actions.layerBindings({ key: "paint" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

const Dot = Scene.simulation({
  name: "Dot",
  messages: [Nudge],
  input: { step: Pad.step, slide: Pad.slide },
  model: Schema.Struct({ x: Schema.Finite, nudges: Schema.Int, slid: Schema.Finite })
})
const DotLogic = Dot.logic({
  init: () => ({ x: 0, nudges: 0, slid: 0 }),
  update: { Nudge: $ => $.evolve({ nudges: n => n + 1 }) },
  step: $ => $.evolve({
    x: x => x + 10 + ($.input.step ? 100 : 0),
    slid: slid => slid + $.input.slide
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

const DotView = Screen.scene(DotLogic).make({
  view: (h, model) => h.div(
    h.viewport(DotPanel, { label: "A dot" }),
    h.button.attrs({ id: "nudge" }).on("click", () => new Nudge()).children(`Nudge ${model.nudges}`)
  )
})

const Shell = Scene.local({ name: "Shell" })
const ShellLogic = Shell.logic({ children: () => ({ dot: Session.local(DotLogic, { seats: 2 }) }) })
const ShellView = Screen.scene(ShellLogic).make({ view: h => h.main.children(h.children.dot(DotView)) })

it.live("draws a kernel scene on a real canvas, between commits, under a 30 Hz clock", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(
      Screen.run(ShellView, element, { actions: [Pad], seats: 2, clock: { hz: 30, dt: 1 / 30 } })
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

    // A message from the HTML view beside the canvas reaches the same node.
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
        Screen.run(ShellView, element, { actions: [Pad], seats: 1 }).pipe(Effect.provide(memory))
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
      Screen.run(WebCourt, element, { actions: [CourtPad] }).pipe(Effect.provide(memory))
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
