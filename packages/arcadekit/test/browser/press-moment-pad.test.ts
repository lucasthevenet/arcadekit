/** A gamepad tells nobody of a press, and one with a stick that never rests has a new `timestamp` all the time. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Frets = Input.actions("PadMoment", { Green: Input.button() })
const FretKeys = Input.bind(Frets, { Green: [Input.pad("South")] })
const heard: { readonly tick: number; readonly ago: number }[] = []
class Page extends Node.Service<Page>()("PadPage", {
  make: Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.map(Node.tick, tick => void heard.push({ tick, ago })))
}) {}

for (const [name, stamp] of [
  ["whose stick always moves", (now: number) => now], ["without a time of its own", () => 0]
] as const) it.live(`a pad ${name} says when to a few milliseconds`, () => Effect.gen(function*() {
  heard.length = 0
  const element = document.body.appendChild(document.createElement("div")), presses: number[] = []
  for (let at = performance.now() + 400; presses.length < 60; at += 61 + (presses.length * 37) % 29) presses.push(at)
  // A page that stands still for a whole press cannot know of it, and one that stands still between two presses takes
  // them for one. So a press counts only when the pad was seen released before it.
  const events: number[] = []
  let down = false
  const pads = vi.spyOn(navigator, "getGamepads").mockImplementation(() => {
    const now = performance.now(), press = presses.find(at => at <= now && now < at + 30), pressed = press !== undefined
    if (pressed && !down) events.push(press)
    down = pressed
    return [{ connected: true, timestamp: stamp(now), axes: [Math.sin(now), 0], buttons: [{ pressed, value: Number(pressed) }] } as never]
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => { pads.mockRestore(); element.remove() }))
  const handle = yield* Browser.attach(Browser.node(Page, h => h.div("")), element).pipe(Effect.provide(Input.layer(FretKeys)))
  const shown: { readonly last: number; readonly dropped: number }[] = []
  yield* Effect.forkScoped(Browser.drive(Object.assign(Object.create(handle) as typeof handle, {
    draw: (timing: Parameters<typeof handle.draw>[0], time: number) => {
      shown.push({ last: handle.page.tick, dropped: timing.dropped })
      return handle.draw(timing, time)
    }
  }), element))
  yield* Effect.sleep(presses.at(-1)! - performance.now() + 200)
  expect(events.length).toBeGreaterThan(50)
  expect(heard.length).toBe(events.length)
  const lost = (tick: number) => shown.reduce((all, { last, dropped }) => last < tick ? all + dropped : all, 0)
  // A busy machine is late with a look now and then, so a tenth at each end does not count.
  const starts = heard.map(({ tick, ago }, i) => (tick + lost(tick) - ago * 60) * 1000 / 60 - events[i]!).sort((a, b) => a - b)
  expect(starts[53 * events.length / 60 | 0]! - starts[6]!).toBeLessThan(9)
}))
