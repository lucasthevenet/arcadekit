import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp } from "vitest/browser"
import { run as webgl } from "../pixi-three.browser.ts"
import { run as webgpu } from "../vgpu.browser.ts"

beforeEach(async () => {
  const errors: string[] = []
  // Driver diagnostics are emitted by Chromium directly, outside the JavaScript console.
  const session = cdp()
  const driverLog = ({ entry }: { entry: { text: string } }) => {
    if (/INVALID_OPERATION|INVALID_VALUE/.test(entry.text)) errors.push(entry.text)
  }
  session.on("Log.entryAdded", driverLog)
  await session.send("Log.enable")
  vi.spyOn(console, "error").mockImplementation((...values) => { errors.push(values.join(" ")) })
  vi.spyOn(console, "warn").mockImplementation((...values) => {
    if (/INVALID_OPERATION|INVALID_VALUE/.test(values.join(" "))) errors.push(values.join(" "))
  })
  return async () => {
    session.off("Log.entryAdded", driverLog)
    await session.send("Log.disable")
    expect(errors).toEqual([])
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.querySelectorAll("canvas").forEach(canvas => canvas.remove())
})

it.live.each(["Pixi", "Three"] as const)("%s restores WebGL resources after repeated context loss", name =>
  Effect.gen(function*() {
    expect(yield* webgl(name)).toMatchObject({ x: 152, cycles: 5, pendingFrames: 0 })
  }))

it.live("Vgpu replaces lost devices and releases the remounted host", () => Effect.gen(function*() {
  expect(yield* webgpu).toEqual({ cycles: 5, devices: 7, errors: [] })
}))
