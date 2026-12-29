/** When a press was, under real events and with the clock of a real page. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { keyboard, mouse, touch } from "../controls.ts"

const Frets = Input.actions("Moment", {
  Key: Input.button(), Point: Input.button(), Hold: Input.button()
})
const FretKeys = Input.bind(Frets, { Key: [Input.key("KeyF")], Point: [Input.pointerDown()], Hold: [] })
const heard: { readonly name: string; readonly tick: number; readonly ago: number }[] = []

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Draw2D.Rect.add("Field", { x: 0, y: 0, width: 200, height: 100, fill: "teal" })
    for (const name of ["Key", "Point", "Hold"] as const) {
      yield* Node.connect(Seat.anyone.pressed(Frets[name]), ({ ago }) => Effect.map(Node.tick, tick => void heard.push({ name, tick, ago })))
    }
  })
}) {}
const Field = Browser.surface(Page, { size: [200, 100] })
const View = Browser.node(Page, h => h.div(
  h.viewport(Field),
  h.div.attrs({ id: "hold", style: "position:absolute;left:220px;top:0;width:80px;height:80px;background:teal", ...h.hold(Frets.Hold) })
))

it.live("a key, a pointer and an element say when the browser had them", () => Effect.gen(function*() {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const element = document.createElement("div")
    element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px"
    document.body.append(element)
    return element
  }), element => Effect.sync(() => element.remove()))
  // What the browser says of each press, heard before the page does.
  const stamps: { readonly name: string; readonly at: number }[] = []
  const note = (event: Event) => {
    const name = event.type === "keydown" ? "Key" : (event.target as Element).id === "hold" ? "Hold" : "Point"
    stamps.push({ name, at: event.timeStamp })
  }
  for (const type of ["keydown", "pointerdown"]) window.addEventListener(type, note, { capture: true })
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    for (const type of ["keydown", "pointerdown"]) window.removeEventListener(type, note, { capture: true })
  }))
  // The loop of a page, which also tells this test what every displayed frame dropped.
  const handle = yield* Browser.attach(View, element).pipe(Effect.provide([Canvas.layer, Input.layer(FretKeys)]))
  const shown: { readonly last: number; readonly dropped: number }[] = []
  yield* Effect.forkScoped(Browser.drive(Object.assign(Object.create(handle) as typeof handle, {
    draw: (timing: Parameters<typeof handle.draw>[0], time: number) => {
      shown.push({ last: handle.page.tick, dropped: timing.dropped })
      return handle.draw(timing, time)
    }
  }), element))
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("canvas")).not.toBeNull()))
  yield* Effect.sleep("300 millis")
  // Every seventh frame is late.
  let frames = 0, running = true
  const busy = () => {
    if (++frames % 7 === 0) for (const end = performance.now() + 20; performance.now() < end;);
    if (running) requestAnimationFrame(busy)
  }
  requestAnimationFrame(busy)
  yield* Effect.addFinalizer(() => Effect.sync(() => { running = false }))
  for (let i = 0; i < 40; i++) {
    yield* keyboard("f")
    yield* Effect.sleep(20 + (i * 37) % 23)
    yield* touch("touchStart", { id: 1, x: 260, y: 40 })
    yield* Effect.sleep(20 + (i * 29) % 19)
    yield* touch("touchEnd")
    // The answer to a touch comes with a frame. Without a wait, every press of the mouse falls in the same part of one.
    yield* Effect.sleep(20 + (i * 23) % 17)
    yield* mouse("mousePressed", 50, 50, 1)
    yield* mouse("mouseReleased", 50, 50)
    yield* Effect.sleep(20 + (i * 31) % 29)
  }
  yield* Effect.sleep("200 millis")

  const dt = 1000 / 60
  for (const name of ["Key", "Point", "Hold"]) {
    const events = stamps.filter(one => one.name === name), presses = heard.filter(one => one.name === name)
    expect(presses.length).toBe(events.length)
    /** The ticks that were dropped before the frame that ran this one. */
    const lost = (tick: number) => shown.reduce((all, { last, dropped }) => last < tick ? all + dropped : all, 0)
    // What is left of a press without its tick is when the clock started, which is one time for all of them.
    // One that is further from its tick is cut, so it has no moment to compare. Only a page that drops ticks has those.
    const whole = presses.map(({ ago }) => Math.abs(ago) < 8 / 60)
    const starts = presses.map(({ tick, ago }, i) => events[i]!.at - (tick + lost(tick) - ago * 60) * dt).filter((_, i) => whole[i])
    const today = presses.map(({ tick }, i) => events[i]!.at - (tick + lost(tick)) * dt)
    const wide = (all: readonly number[]) => Math.max(...all) - Math.min(...all)
    expect(starts.length).toBeGreaterThan(30)
    expect(wide(starts)).toBeLessThan(0.4)
    expect(wide(today)).toBeGreaterThan(10)
  }
}))
