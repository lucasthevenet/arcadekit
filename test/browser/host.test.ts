import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { userEvent } from "vitest/browser"
import { BrowserHost } from "arcadekit/browser"
import { Screen } from "../../examples/rink/rink.ts"

it.live("the focused canvas accepts keyboard input and releases it on unmount", () => Effect.gen(function*() {
  const canvas = yield* Effect.acquireRelease(
    Effect.sync(() => document.body.appendChild(document.createElement("canvas"))),
    element => Effect.sync(() => element.remove())
  )
  yield* Effect.scoped(Effect.gen(function*() {
    const host = yield* BrowserHost.mountEffect(Screen, {}, canvas)
    canvas.focus()
    expect(document.activeElement).toBe(canvas)
    yield* Effect.promise(async () => {
      await userEvent.keyboard("{ArrowRight>}")
      try {
        await expect.poll(() => Effect.runPromise(host.read(s => s.model.x))).toBeGreaterThan(160)
      } finally {
        await userEvent.keyboard("{/ArrowRight}")
      }
    })
  }))
  expect(canvas.hasAttribute("tabindex")).toBe(false)
}))
