import { expect, it } from "@effect/vitest"
import { afterEach, vi } from "vitest"
import { cloudLayer } from "../src/world/clouds.ts"

afterEach(() => vi.unstubAllGlobals())

it("keeps the painted sky visible when WebGPU is unavailable", () => {
  const requestAdapter = vi.fn()
  vi.stubGlobal("navigator", { gpu: { requestAdapter } })
  const layer = cloudLayer(false, 0)
  expect(requestAdapter).not.toHaveBeenCalled()
  expect(layer.map.image.data).toEqual(new Uint8Array(4))
  layer.dispose()
})

it("closes a device that arrives after the race has been unmounted", async () => {
  const destroy = vi.fn()
  const requestDevice = vi.fn(async () => ({ destroy }))
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice }) } })
  const layer = cloudLayer(true, 0)
  await Promise.resolve()
  expect(requestDevice).toHaveBeenCalledOnce()
  layer.dispose()
  await Promise.resolve()
  expect(destroy).toHaveBeenCalledOnce()
  expect(layer.map.image.data).toEqual(new Uint8Array(4))
})
