/** A surface of nodes that draw themselves, with a canvas for each renderer that needs one. */
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Option } from "effect"
import { vi } from "vitest"
import { cdp } from "vitest/browser"
import { Input, Node, Node2D, Node3D, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D, Renderer } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { Pixi } from "@arcadekit/pixi"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { guard } from "./guard.ts"

guard()

const size = [100, 100] as const
const red = [255, 0, 0], lime = [0, 255, 0], blue = [0, 0, 255]
const canvases = (element: Element) => [...element.querySelectorAll("canvas")]
const boxOf = (element: Element) => element.querySelector<HTMLElement>("[data-arcadekit-surface]")!
/** What a player sees: every canvas over the one before it. It is read in the task that has drawn it. */
const seen = (element: Element) => {
  const to = document.createElement("canvas")
  ;[to.width, to.height] = size
  const ctx = to.getContext("2d")!
  ctx.fillRect(0, 0, ...size)
  for (const canvas of canvases(element)) ctx.drawImage(canvas, 0, 0, ...size)
  return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]
}

const Pad = Input.actions("Pad", {
  Next: Input.button([Input.key("KeyN")]), Toast: Input.button([Input.key("KeyT")]),
  X: Input.axis([Input.pointer("x", { surface: true })]), Y: Input.axis([Input.pointer("y", { surface: true })])
})
/** A red wall that fills the picture, with an eye that looks at it. */
class World extends Node.Service<World>()("World", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 5 })
    yield* Draw3D.Camera.add("Eye", { projection: "orthographic", height: 10, lookAt: [0, 0, 0] })
    yield* Draw3D.Box.add("Wall", { position: [0, 0, -5], scale: [20, 20, 1], color: 0xff0000 })
  })
}) {}
const bar = (fill: string, y = 0) => Draw2D.Rect.add(`Bar${y}`, { x: 0, y, width: 100, height: 20, fill })
/** The menu comes first, and the race only once it is gone. */
class Menu extends Node.Service<Menu>()("Menu", { make: () => bar("blue") }) {}
class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*() {
    yield* bar("lime", 80)
    yield* World.add("World")
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const menu = yield* Node.group("Menu", Menu), race = yield* Node.group("Race", Race)
    const at = yield* Node.state({ x: 0, y: 0 })
    yield* menu.spawn()
    yield* Node.connect(Seat.anyone.pressed(Pad.Next), () => Effect.andThen(menu.free(), race.spawn()))
    yield* Node.process(Effect.gen(function*() {
      const { X, Y } = yield* Seat.of(Seat.first).read(Pad)
      yield* at.set({ x: X, y: Y })
    }))
    return { at: at.get }
  })
}) {}
const opened = (view: unknown, layer: Layer.Layer<any>) => Effect.gen(function*() {
  const element = yield* stage
  const handle = (yield* Effect.provide(Browser.attach(view as any, element, { input: [Pad] } as any) as any, layer)) as Browser.Handle<any, never>
  return { element, handle }
})
const next = (handle: Browser.Handle<any, never>, code = "KeyN") => Effect.gen(function*() {
  document.dispatchEvent(new KeyboardEvent("keydown", { code }))
  yield* handle.tick
  document.dispatchEvent(new KeyboardEvent("keyup", { code }))
  yield* handle.tick
})
const inBrowser = <A>(effect: Effect.Effect<A, any, any>) => effect.pipe(Effect.scoped, Effect.provide(services)) as Effect.Effect<A>

const planes: Record<string, Layer.Layer<any>> = { Canvas: Canvas.layer, Pixi: Pixi.layer }
for (const [name, plane] of Object.entries(planes)) {
  it.live(`puts a world that comes late behind what ${name} draws, and keeps the canvas of the menu`, () => inBrowser(Effect.gen(function*() {
    const { element, handle } = yield* opened(Browser.surface(Page, { size }), Layer.merge(Three.layer, plane))
    yield* presentUntil(handle, () => canvases(element).length > 0 && seen(element)(50, 10)[2] === 255)
    const [flat] = canvases(element)
    expect(canvases(element)).toHaveLength(1)
    yield* next(handle)
    yield* presentUntil(handle, () => canvases(element).length === 2 && seen(element)(50, 50)[0] === 255)
    expect(canvases(element)[1]).toBe(flat)
    const at = seen(element)
    expect([at(50, 90), at(50, 50), at(50, 10)]).toEqual([lime, red, red])
    // Both cover the same part of the page, and the plane is what lies on top.
    const [one, two] = canvases(element).map(canvas => JSON.stringify(canvas.getBoundingClientRect()))
    expect(one).toBe(two)
    const { x, y } = flat!.getBoundingClientRect()
    expect(document.elementFromPoint(x + 5, y + 5)).toBe(flat)
  })))
}

it.live("is one thing to a keyboard, a pointer and a screen reader, however many canvases it has", () => inBrowser(Effect.gen(function*() {
  const { element, handle } = yield* opened(Browser.surface(Page, { size, label: "Canyon" }), Layer.merge(Three.layer, Canvas.layer))
  yield* next(handle)
  yield* presentUntil(handle, () => canvases(element).length === 2)
  const box = boxOf(element)
  expect([box.getAttribute("aria-label"), box.getAttribute("role"), box.tabIndex, box.style.touchAction]).toEqual(["Canyon", "group", 0, "none"])
  expect(element.querySelectorAll("[tabindex], [aria-label]")).toHaveLength(1)
  const { x, y } = box.getBoundingClientRect()
  yield* Effect.promise(() => cdp().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 75, y: y + 25 } as never))
  yield* handle.tick
  expect(handle.read((page: any) => page.at)).toEqual({ x: 0.5, y: -0.5 })
})))

it.live("takes its canvases with it, and says why a renderer cannot open", () => inBrowser(Effect.gen(function*() {
  class Screens extends Node.Service<Screens>()("Screens", {
    make: Effect.fnUntraced(function*() {
      const race = yield* Node.group("Race", Race)
      yield* race.spawn()
      yield* Node.connect(Seat.anyone.pressed(Pad.Next), () => race.free())
    })
  }) {}
  const shown = Browser.surface(Race, { size }), view = Browser.node(Screens, h => h.main(...h.nodes(shown)))
  const { element, handle } = yield* opened(view, Layer.merge(Three.layer, Canvas.layer))
  yield* presentUntil(handle, () => canvases(element).length === 2)
  const kept = canvases(element)
  yield* next(handle)
  yield* presentUntil(handle, () => boxOf(element) === null && kept.every(canvas => canvas.parentNode === null))

  const broken = Layer.effect(Draw3D.Renderer3D, Effect.map(Draw3D.Renderer3D, one => ({
    ...one, open: () => Effect.fail(new Renderer.Unavailable({ backend: "Three.js", cause: new Error("no card") }))
  }))).pipe(Layer.provide(Three.layer))
  const exit = yield* Effect.exit(Browser.run(Browser.surface(Race, { size }), yield* stage) as Effect.Effect<never>).pipe(
    Effect.provide(Layer.merge(broken, Canvas.layer))
  )
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ _tag: "RendererUnavailable", backend: "Three.js" })
})))

class Tint extends Node.Service<Tint>()("Tint", {
  make: ({ fill }: { readonly fill: string }) => Draw2D.Rect.add("Fill", { x: 0, y: 0, width: 100, height: 100, fill })
}) {}
class Fading extends Node.Service<Fading>()("Fading", {
  make: Effect.fnUntraced(function*() {
    const tints = yield* Node.group("Tint", Tint), toasts = yield* Node.group("Toast", Menu)
    yield* tints.spawn({ fill: "red" })
    yield* Node.connect(Seat.anyone.pressed(Pad.Next), () => Effect.andThen(tints.free(), tints.spawn({ fill: "blue" })))
    yield* Node.connect(Seat.anyone.pressed(Pad.Toast), () => toasts.spawn())
  })
}) {}

it.live("fades when another node draws the back of the picture, and not when something comes over it", () => inBrowser(Effect.gen(function*() {
  const { element, handle } = yield* opened(Browser.surface(Fading, { size, crossfadeMs: 1000 }), Canvas.layer)
  yield* presentUntil(handle, () => seen(element)(50, 50)[0] === 255)
  yield* next(handle, "KeyT")
  present(handle, 100)
  expect([seen(element)(50, 10), seen(element)(50, 50)]).toEqual([blue, red])
  yield* next(handle)
  present(handle, 200)
  expect(seen(element)(50, 50)).toEqual(red)
  present(handle, 700)
  const [r, , b] = seen(element)(50, 50)
  expect([r! > 100 && r! < 155, b! > 100 && b! < 155]).toEqual([true, true])
  present(handle, 1300)
  expect(seen(element)(50, 50)).toEqual(blue)
})))

it.live("opens its devices and shows nothing until its node says so", () => inBrowser(Effect.gen(function*() {
  let there = false
  const drawn = vi.fn()
  class Scene extends Node.Service<Scene>()("Scene", {
    make: Effect.fnUntraced(function*() {
      yield* bar("lime")
      yield* Canvas.paint(() => (drawn(), null))
      return { there: Effect.sync(() => there) }
    })
  }) {}
  const { element, handle } = yield* opened(Browser.surface(Scene, { size, until: scene => scene.there, crossfadeMs: 1000 }), Canvas.layer)
  yield* presentUntil(handle, () => canvases(element).length === 1)
  for (let i = 0; i < 3; i++) present(handle)
  expect(drawn).not.toHaveBeenCalled()
  expect(seen(element)(50, 10)).toEqual([0, 0, 0])
  there = true
  present(handle, 100)
  // It is there at once: there was nothing to fade from.
  expect(seen(element)(50, 10)).toEqual(lime)
  there = false
  present(handle, 200)
  expect(seen(element)(50, 10)).toEqual(lime)
})))

it.live("tells its nodes how large it is and what a draw took, on the processor and on the card", () => inBrowser(Effect.gen(function*() {
  let last: Browser.Screen | undefined
  class Scene extends Node.Service<Scene>()("Scene", {
    make: Effect.fnUntraced(function*() {
      yield* World.add("World")
      yield* Canvas.paint(() => Effect.map(Browser.screen, screen => { last = screen; return null }))
      return { screen: Browser.screen }
    })
  }) {}
  const { handle } = yield* opened(Browser.surface(Scene, { size }), Layer.merge(Three.layer, Canvas.layer))
  yield* presentUntil(handle, () => last !== undefined)
  expect(last).toEqual({ size: [100, 100], cost: 0, gpuCost: undefined })
  // The card reports some frames later. Three.js is timed, and the canvas over it never is.
  yield* presentUntil(handle, () => (last?.gpuCost ?? 0) > 0)
  expect(last!.cost).toBeGreaterThan(0)
  expect(handle.read((scene: any) => scene.screen)).toEqual(last)
})))

it.live("lets the page round its corners, as those of a canvas", () => inBrowser(Effect.gen(function*() {
  class Scene extends Node.Service<Scene>()("Scene", { make: () => bar("lime") }) {}
  const { element, handle } = yield* opened(Browser.surface(Scene, { size }), Canvas.layer)
  yield* presentUntil(handle, () => canvases(element).length === 1)
  const box = boxOf(element), { left, top, width, height } = box.getBoundingClientRect()
  const hit = (x: number, y: number) => box.contains(document.elementFromPoint(left + x, top + y))
  expect(hit(1, 1)).toBe(true)
  box.style.borderRadius = "40px"
  expect(hit(1, 1)).toBe(false)
  expect(hit(width - 2, height - 2)).toBe(false)
  expect(hit(width / 2, height / 2)).toBe(true)
})))

/** A runner, and a mark that is left where it was at its third tick. */
class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*() {
    const at = yield* Node2D.place({ x: 0, y: 40 }), steps = yield* Node.state(0)
    yield* Node.process(Effect.andThen(at.update(pose => ({ ...pose, x: pose.x + 10 })), steps.update(n => n + 1)))
    return { steps: steps.get }
  })
}) {}
class Mark extends Node.Service<Mark>()("Mark", { make: () => Node2D.place({ x: 80, y: 80 }) }) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const marks = yield* Node.group("Marks", Mark), runner = yield* Runner.add("Runner")
    yield* Node.process(Effect.flatMap(runner.steps, steps => steps === 3 ? marks.spawn() : Effect.void))
  })
}) {}
class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Node.simulation(Track))
    yield* Node.follow(Runner, RunnerView, { in: match })
    yield* Node.follow(Mark, MarkView, { in: match })
    const tick = Effect.map(match.predicted(() => Node.tick), Option.getOrElse(() => 0))
    yield* Draw2D.Rect.add("Lamp", { x: 90, y: 0, width: 10, height: 10, fill: Effect.map(tick, tick => tick > 3 ? "red" : "lime") })
  })
}) {}
class RunnerView extends Node.Service<RunnerView>()("RunnerView", {
  make: ({ steps }: Node.Observed<typeof Runner>) => Draw2D.Rect.add("Body", {
    x: 0, y: 0, width: 10, height: 10, fill: Effect.map(steps, steps => steps > 3 ? "red" : "lime")
  })
}) {}
class MarkView extends Node.Service<MarkView>()("MarkView", {
  make: (_: Node.Observed<typeof Mark>) => Draw2D.Rect.add("Spot", { x: 0, y: 0, width: 10, height: 10, fill: "blue" })
}) {}

it.live("draws the game as it was, for a tool that shows an earlier tick", () => inBrowser(Effect.gen(function*() {
  const { element, handle } = yield* opened(Browser.surface(Chase, { size }), Canvas.layer)
  const [path, match] = [...handle.page.sessions][0]!, commits = new Map([[0, match.running!.state]])
  while (match.running!.state.tick < 6) {
    yield* handle.tick
    commits.set(match.running!.state.tick, match.running!.state)
  }
  const black = [0, 0, 0], colors = (...at: readonly number[]) => {
    present(handle)
    const read = seen(element)
    return [...at.map(x => read(x + 5, 45)), read(85, 85), read(95, 5)]
  }
  yield* presentUntil(handle, () => canvases(element).length === 1)
  expect(colors(20, 60)).toEqual([black, red, blue, red])
  handle.clock.pause(new Map([[path, commits.get(2)!]]))
  // The mark was not there yet, so it is nowhere.
  expect(colors(20, 60)).toEqual([lime, black, black, lime])
  expect(seen(element)(5, 5)).toEqual(black)
  handle.clock.pause(new Map([[path, commits.get(5)!]]))
  expect(colors(50, 60)).toEqual([red, black, blue, red])
  handle.clock.resume()
  expect(colors(50, 60)).toEqual([black, red, blue, red])
})))

it.live("a camera stands still with the clock, and looks at the target of an earlier tick for as long as that is shown", () => inBrowser(Effect.gen(function*() {
  class Trail extends Node.Service<Trail>()("Trail", {
    make: (_: Node.Observed<typeof Runner>) => Effect.andThen(
      Draw2D.Rect.add("Body", { x: -5, y: -5, width: 10, height: 10, fill: "red" }), Draw2D.Camera.add("Camera", { smoothing: 5 })
    )
  }) {}
  const { element, handle } = yield* opened(Browser.game(Node.simulation(Runner), Trail, { size }), Canvas.layer)
  const [path, match] = [...handle.page.sessions][0]!, commits = new Map([[match.running!.state.tick, match.running!.state]])
  yield* presentUntil(handle, () => canvases(element).length === 1)
  /** Where the runner is on the surface. The camera is behind it by as much as that is not the middle. */
  const at = (time: number) => {
    present(handle, time)
    const read = seen(element)
    return Array.from({ length: 100 }, (_, x) => x).filter(x => read(x, 50)[0]! > 127).reduce((all, x, _, { length }) => all + (x + 0.5) / length, 0)
  }
  expect(at(0)).toBeCloseTo(50, 0)
  for (let i = 0; i < 6; i++) {
    yield* handle.tick
    commits.set(match.running!.state.tick, match.running!.state)
  }
  const behind = at(100)
  expect(behind).toBeGreaterThan(60)
  handle.clock.pause()
  expect(at(5000)).toBe(behind)
  handle.clock.pause(new Map([[path, commits.get(3)!]]))
  expect(at(6000)).toBeCloseTo(50, 0)
  // It goes on where it was.
  handle.clock.resume()
  expect(at(7000)).toBe(behind)
  yield* handle.tick
  expect(at(7016)).not.toBe(behind)
})))
