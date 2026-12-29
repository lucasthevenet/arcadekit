/** What the page of a browser tells its nodes when the player leaves. Real tabs are in `attention.e2e.mjs`. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

/** Run a page that says what it knows, in a document that is hidden and has the focus as the test says. */
const watched = Effect.gen(function*() {
  const seen = { tick: 0, away: 0, visible: true, focused: true }, at = { hidden: false, focus: true }
  let after = () => {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Node.connect(Browser.away, () => Effect.sync(() => { seen.away++ }))
      yield* Node.process(Effect.gen(function*() {
        Object.assign(seen, { tick: yield* Node.tick, visible: yield* Browser.visible, focused: yield* Browser.focused })
        after()
      }))
    })
  }) {}
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    Object.defineProperty(document, "hidden", { get: () => at.hidden, configurable: true })
    document.hasFocus = () => at.focus
    return document.body.appendChild(document.createElement("div"))
  }), made => Effect.sync(() => {
    made.remove()
    for (const name of ["hidden", "hasFocus"]) Reflect.deleteProperty(document, name)
  }))
  yield* Effect.forkScoped(Browser.run(Browser.node(Page, h => h.p("Harbour")), element))
  yield* until(() => expect(seen.tick).toBeGreaterThan(5))
  const hide = () => {
    Object.assign(at, { hidden: true, focus: false })
    document.dispatchEvent(new Event("visibilitychange"))
  }
  return { seen, at, hide, then: (run: () => void) => { after = () => { after = () => {}; run() } } }
})

it.live("the last ticks run inside of the event, also right after a frame", () => Effect.gen(function*() {
  const { seen, hide, then } = yield* watched
  let before = 0, inside = 0
  // The microtask runs when the frame is done, and before anything else that waits.
  then(() => queueMicrotask(() => {
    before = seen.tick
    hide()
    inside = seen.tick - before
  }))
  yield* until(() => expect(seen.visible).toBe(false))
  expect(inside).toBe(2)
  yield* Effect.sleep("100 millis")
  expect(seen).toEqual({ tick: before + 2, away: 1, visible: false, focused: false })
}).pipe(Effect.scoped))

it.live("another window is a leave with the page in view, and a frame that takes the focus is none", () => Effect.gen(function*() {
  const { seen, at } = yield* watched
  const passes = () => {
    const { tick } = seen
    return until(() => expect(seen.tick).toBeGreaterThan(tick + 3))
  }
  window.dispatchEvent(new Event("blur"))
  yield* passes()
  expect(seen).toMatchObject({ away: 0, visible: true, focused: true })
  at.focus = false
  window.dispatchEvent(new Event("blur"))
  yield* passes()
  expect(seen).toMatchObject({ away: 1, visible: true, focused: false })
}).pipe(Effect.scoped))
