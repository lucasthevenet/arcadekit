import { afterEach, beforeEach, expect, vi } from "@effect/vitest"
import { cdp } from "vitest/browser"

/** Fail every test of the calling file that logs an error or has the graphics driver report one. */
export function guard() {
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
