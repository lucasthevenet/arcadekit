import { expect, test } from "vitest"
import { cdp } from "vitest/browser"
import * as saves from "../save.browser.ts"

test("IndexedDB preserves both revisions after a write conflict and a quota failure", async () => {
  const session = cdp()
  const origin = location.origin
  const expected = [["WindRelay", "active", 2], ["Race", "paused", 1], ["Pause", "active", 0]]
  await session.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1024 * 1024 })
  try {
    expect(await saves.create()).toBe(1)
    expect(await saves.restore()).toEqual(expected)
    expect(await saves.compete()).toEqual(["2", "Conflict"])
    expect(await saves.overflow()).toEqual(["QuotaExceeded", 2, 1])
    expect(await saves.restore()).toEqual(expected)
  } finally {
    await session.send("Storage.overrideQuotaForOrigin", { origin })
    await saves.remove()
  }
})
