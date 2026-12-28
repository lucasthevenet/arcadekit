import { afterEach, beforeEach, expect, vi } from "@effect/vitest"
import { inject } from "vitest"
import { cdp } from "vitest/browser"
import { offer } from "./cards.ts"

/**
 * Fail every test of the calling file that logs an error or has the graphics driver report one. Each test runs on the card
 * of its project.
 */
export function guard() {
  beforeEach(() => { offer(inject("card") ?? "strong") })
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
}
