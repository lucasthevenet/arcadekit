/** What presses a button when the finger lifts: a click in a view, an Effect of a click, and a drawn control. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { keyboard, mouse, opened, touch } from "../controls.ts"

const Pads = Input.actions("Lifted", { Click: Input.button(), Made: Input.button(), Drawn: Input.button() })
const names = ["Click", "Made", "Drawn"] as const
const heard: { readonly name: string; readonly tick: number; readonly ago: number }[] = []

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const drawn = yield* UI.Button.add("Drawn", { label: "Drawn", align: { x: "start", y: "start" }, minWidth: 80, maxWidth: 80, minHeight: 60, maxHeight: 60 })
    yield* Node.connect(drawn.pressed, () => Seat.of(Seat.first).press(Pads.Drawn))
    for (const name of names) {
      yield* Node.connect(Seat.anyone.pressed(Pads[name]), ({ ago }) => Effect.map(Node.tick, tick => void heard.push({ name, tick, ago })))
    }
  })
}) {}
const Field = Browser.surface(Page, { size: [200, 100] })
const at = (left: number) => `position:absolute;left:${left}px;top:0;width:80px;height:60px`
const View = Browser.node(Page, h => h.div(
  h.viewport(Field),
  h.button.attrs({ id: "click", style: at(220) }).on("click", Pads.Click).children("Click"),
  h.button.attrs({ id: "made", style: at(320) }).on("click", Input.press(Pads.Made)).children("Made")
))
const places = { Click: 260, Made: 360, Drawn: 40 }

it.live("says when the finger lifted, and not when it went down", () => Effect.gen(function*() {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const element = document.createElement("div")
    element.style.cssText = "position:fixed;left:0;top:0;width:420px;height:200px"
    document.body.append(element)
    return element
  }), element => Effect.sync(() => element.remove()))
  const downs: number[] = [], ups: number[] = []
  const listeners = new AbortController(), { signal } = listeners
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  window.addEventListener("pointerdown", ({ timeStamp }) => { downs.push(timeStamp) }, { capture: true, signal })
  window.addEventListener("pointerup", ({ timeStamp }) => { ups.push(timeStamp) }, { capture: true, signal })
  const handle = yield* Browser.attach(View, element).pipe(Effect.provide([Canvas.layer, Input.layer(Input.bind(Pads, { Click: [], Made: [], Drawn: [] }))]))
  const shown: { readonly last: number; readonly dropped: number }[] = []
  yield* Effect.forkScoped(Browser.drive(Object.assign(Object.create(handle) as typeof handle, {
    draw: (timing: Parameters<typeof handle.draw>[0], time: number) => {
      shown.push({ last: handle.page.tick, dropped: timing.dropped })
      return handle.draw(timing, time)
    }
  }), element))
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("canvas")).not.toBeNull()))
  yield* Effect.sleep("300 millis")
  const order: string[] = []
  for (let i = 0; i < 60; i++) {
    const name = names[i % 3]!, x = places[name], held = 5 + (i * 37) % 90
    order.push(name)
    // Half of them are a mouse, and the others a finger.
    if (i % 2 === 0) {
      yield* mouse("mousePressed", x, 30, 1)
      yield* Effect.sleep(held)
      yield* mouse("mouseReleased", x, 30)
    } else {
      yield* touch("touchStart", { id: 1, x, y: 30 })
      yield* Effect.sleep(held)
      yield* touch("touchEnd")
    }
    yield* Effect.sleep(40 + (i * 29) % 19)
  }
  yield* Effect.sleep("200 millis")

  expect([downs.length, ups.length]).toEqual([60, 60])
  expect(heard.map(({ name }) => name)).toEqual(order)
  const dt = 1000 / 60, wide = (all: readonly number[]) => Math.max(...all) - Math.min(...all)
  const lost = (tick: number) => shown.reduce((all, { last, dropped }) => last < tick ? all + dropped : all, 0)
  // A press further than 8 ticks from its tick is cut, so it has no moment to compare. Only a page that drops ticks has those.
  const starts = (events: readonly number[], name: string) => heard.flatMap((one, i) =>
    one.name === name && Math.abs(one.ago) < 8 / 60 ? [events[i]! - (one.tick + lost(one.tick) - one.ago * 60) * dt] : [])
  for (const name of names) {
    const lifts = wide(starts(ups, name)), pressed = wide(starts(downs, name))
    expect(starts(ups, name).length).toBeGreaterThan(14)
    expect(lifts).toBeLessThan(1)
    expect(pressed).toBeGreaterThan(30)
  }
}))

it.live("a drawn control says when its key went down", () => Effect.gen(function*() {
  const agos: number[] = [], stamps: number[] = []
  const { handle, frame } = yield* opened(() => Effect.gen(function*() {
    const drawn = yield* UI.Button.add("Drawn", { label: "Drawn" })
    yield* drawn.focus
    yield* Node.connect(drawn.pressed, () => Seat.of(Seat.first).press(Pads.Drawn))
    yield* Node.connect(Seat.anyone.pressed(Pads.Drawn), ({ ago }) => Effect.sync(() => void agos.push(ago)))
  }) as never, [UI.DefaultKeys, Input.bind(Pads, { Click: [], Made: [], Drawn: [] })])
  const listeners = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  window.addEventListener("keydown", ({ timeStamp }) => { stamps.push(timeStamp) }, { capture: true, signal: listeners.signal })
  yield* frame
  yield* keyboard("{Enter}")
  // The control hears its key in the first of these ticks, and presses in the second one.
  yield* handle.tickAt(stamps[0]! + 10)
  yield* handle.tickAt(stamps[0]! + 10 + 1000 / 60)
  expect(agos.length).toBe(1)
  expect(agos[0]! * 1000).toBeCloseTo(10 + 1000 / 60, 0)
}))
